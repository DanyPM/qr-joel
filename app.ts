import "dotenv/config";
import express from "express";
import path from "path";
import QRCode from "qrcode";
import sharp from "sharp";
import { fileURLToPath } from "url";
import {
  callJORFSearchOrganisationByWikidataId,
  callJORFSearchPeople,
  callJORFSearchTag,
} from "./JORFSearch.utils.ts";
import umami from "./umami.ts";
import fs from "fs/promises";
import { ConcurrencyLimit } from "./concurrency.ts";
import { functionTagLabel } from "./functionTags.ts";
import { UpstreamUnavailableError } from "./jorf/client.ts";
import { fitLabel } from "./label.ts";
import { escapeHtmlAttr, escapeHtmlText, escapeXml } from "./escape.ts";
import {
  isValidFunctionTag,
  isValidPersonName,
  isValidWikidataId,
  parseBooleanParam,
  singleQueryValue,
} from "./validate.ts";

type FollowType = "people" | "function_tag" | "organisation";

export const app = express();

const {
  TELEGRAM_BOT_NAME,
  WHATSAPP_BOT_PHONE_NUMBER,
  MATRIX_BOT_USERNAME,
  TCHAP_BOT_USERNAME,
} = process.env;

const isDev = process.env.NODE_ENV === "development";

const devPort = 8080;

export const PORT = isDev ? devPort : 3000;

const HOME_WEBSITE_URL = "https://www.joel-officiel.fr";
export const APP_URL = isDev
  ? `http://localhost:${String(PORT)}`
  : "https://links.joel-officiel.fr";

const PAGE_TITLE_DEFAULT = "JOEL - Journal Electronique";
const PAGE_TITLE_WITH_NAME = "Suivre {NAME} sur JOEL - Journal Electronique";

const whatsappLinkBase = WHATSAPP_BOT_PHONE_NUMBER
  ? `https://wa.me/${WHATSAPP_BOT_PHONE_NUMBER}?text=Bonjour JOEL!`
  : null;
const hasWhatsapp = WHATSAPP_BOT_PHONE_NUMBER != null;

const telegramLinkBase = TELEGRAM_BOT_NAME
  ? `https://t.me/${TELEGRAM_BOT_NAME}?text=Bonjour JOEL!`
  : null;
const hasTelegram = TELEGRAM_BOT_NAME != null;

const matrixLinkBase = MATRIX_BOT_USERNAME
  ? `https://matrix.to/#/@${MATRIX_BOT_USERNAME}`
  : null;
const hasMatrix = MATRIX_BOT_USERNAME != null;

const tchapLinkBase = TCHAP_BOT_USERNAME
  ? `https://www.tchap.gouv.fr/#/user/@${TCHAP_BOT_USERNAME}`
  : null;
const hasTchap = TCHAP_BOT_USERNAME != null;

const signalLinkBase = null;
const hasSignal = false;

// eslint-disable-next-line @typescript-eslint/no-unnecessary-condition
if (!hasTelegram && !hasWhatsapp && !hasMatrix && !hasTchap && !hasSignal) {
  throw new Error(
    "Missing messenger configuration. Set TELEGRAM_BOT_NAME, WHATSAPP_PHONE_NUMBER, MATRIX_BOT_USERNAME or TCHAP_BOT_USERNAME environment variables.",
  );
}

if (
  process.env.NODE_ENV !== "development" &&
  (process.env.UMAMI_HOST === undefined || process.env.UMAMI_ID === undefined)
) {
  throw new Error("UMAMI env not set");
}

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const INDEX_PAGE_CONTENT = await fs.readFile(
  path.join(__dirname, "main.html"),
  "utf8",
);

const WHATSAPP_BLOCK = `<div class="mt-3 rounded-md shadow sm:mt-0 sm:ml-3">
                  <a
                    id="wa-link"
                    class="app"
                    href="{WHATSAPP_LINK}"
                    aria-label="WhatsApp"
                  >
                    <img
                      src="https://upload.wikimedia.org/wikipedia/commons/6/6b/WhatsApp.svg"
                      alt=""
                      class="w-full h-full object-contain"
                      loading="lazy"
                      decoding="async"
                      draggable="false"
                    />
                  </a>
                </div>`;

const TELEGRAM_BLOCK = `<div class="mt-3 rounded-md shadow sm:mt-0 sm:ml-3">
                  <a
                    id="tg-link"
                    class="app"
                    href="{TELEGRAM_LINK}"
                    aria-label="Telegram"
                  >
                    <img
                      src="https://upload.wikimedia.org/wikipedia/commons/8/82/Telegram_logo.svg"
                      alt=""
                      class="w-full h-full object-contain"
                      loading="lazy"
                      decoding="async"
                      draggable="false"
                    />
                  </a>
                </div>`;

const MATRIX_BLOCK = ` <div class="mt-3 rounded-md shadow sm:mt-0 sm:ml-3">
                  <a
                    id="mx-link"
                    class="app"
                    href="{MATRIX_LINK}"
                    aria-label="Matrix"
                  >
                    <img
                      src="https://upload.wikimedia.org/wikipedia/commons/1/13/Element_%28software%29_logo_%282024%29.svg"
                      alt=""
                      class="w-full h-full object-contain"
                      loading="lazy"
                      decoding="async"
                      draggable="false"
                    />
                  </a>
                </div>`;

const TCHAP_BLOCK = `<div class="mt-3 rounded-md shadow sm:mt-0 sm:ml-3">
                  <a
                    id="tc-link"
                    class="app"
                    href="{TCHAP_LINK}"
                    aria-label="Tchap"
                  >
                    <img
                      src="https://www.tchap.gouv.fr/themes/tchap/img/logos/tchap-logo.svg"
                      alt=""
                      class="w-full h-full object-contain"
                      loading="lazy"
                      decoding="async"
                      draggable="false"
                    />
                  </a>
                </div>`;

const APP_URL_QR = APP_URL + "/qrcode";

const FRAME_PATH = path.join(__dirname, "frame.png");
const FONT_PATH = path.join(__dirname, "DejaVuSans-Bold.ttf");
const FONT_BASE64 = await fs.readFile(FONT_PATH, { encoding: "base64" });
const FONT_FAMILY = "JoelSans";

const FONTCONFIG_FILE_PATH = path.join(__dirname, "fontconfig.conf");
if (process.env.FONTCONFIG_FILE === undefined) {
  try {
    await fs.access(FONTCONFIG_FILE_PATH);
  } catch {
    const fontConfig = `<?xml version="1.0"?>\n<!DOCTYPE fontconfig SYSTEM "fonts.dtd">\n<fontconfig>\n  <dir>${path.dirname(
      FONT_PATH,
    )}</dir>\n</fontconfig>\n`;
    await fs.writeFile(FONTCONFIG_FILE_PATH, fontConfig, "utf8");
  }
  process.env.FONTCONFIG_FILE = FONTCONFIG_FILE_PATH;
}

app.disable("x-powered-by");

app.use((_req, res, next) => {
  res.set({
    "Content-Security-Policy": [
      "default-src 'self'",
      "base-uri 'none'",
      "form-action 'none'",
      "frame-ancestors 'none'",
      "object-src 'none'",
      `img-src 'self' ${APP_URL} data: https://upload.wikimedia.org https://www.tchap.gouv.fr`,
      "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
      "font-src 'self' https://fonts.gstatic.com",
      "script-src 'self' https://umami.hellofabien.fr",
      "connect-src 'self' https://umami.hellofabien.fr",
    ].join("; "),
    "X-Content-Type-Options": "nosniff",
    "X-Frame-Options": "DENY",
    "Referrer-Policy": "strict-origin-when-cross-origin",
    "Permissions-Policy": "geolocation=(), camera=(), microphone=()",
    "X-Robots-Tag": "noindex",
  });
  next();
});

// __dirname also holds the compiled server code, so public files are listed
// one by one.
const PUBLIC_FILES = [
  "apple-touch-icon.png",
  "favicon-16x16.png",
  "favicon-32x32.png",
  "logo_round.png",
  "src/output.css",
];
for (const file of PUBLIC_FILES) {
  app.get(`/${file}`, (_req, res) => {
    res.sendFile(file, { root: __dirname });
  });
}

const MAX_CONCURRENT_QR = 4;
const qrLimit = new ConcurrencyLimit(MAX_CONCURRENT_QR);

const DEFAULT_QRCODE_SIZE = 600;
const MIN_QRCODE_SIZE = 100;
const MAX_QRCODE_SIZE = 1000;
// Largest size that fits in the free area at the bottom of frame.png.
const FRAMED_QRCODE_SIZE = 500;

const LABEL_HEIGHT = 120;
const LABEL_SIDE_MARGIN = 32;
const TEXT_COLOR = "#62676c"; // gris JOÉL

const INVALID_NAME_ERROR =
  "Name parameter must be a first name and a last name, without special characters.";
const INVALID_ORGANISATION_ERROR =
  "Organisation parameter must be a Wikidata id, such as Q643290.";
const INVALID_TAG_ERROR = "Function tag parameter is invalid.";

// API endpoint: /api/qrcode?url=https://example.com&size=500
app.get("/qrcode", async (req, res) => {
  let holdsRenderSlot = false;

  try {
    // Output size
    const requestedSize = parseInt(singleQueryValue(req.query.size) ?? "", 10);

    let frameEnabled = true;
    if (req.query.frame != undefined && req.query.frame === "false")
      frameEnabled = false;

    if (req.query.size != undefined && frameEnabled)
      return res
        .status(400)
        .json({ error: "Cannot use fixed size and frame at the same time." });

    const qr_code_size = frameEnabled
      ? FRAMED_QRCODE_SIZE
      : isNaN(requestedSize)
        ? DEFAULT_QRCODE_SIZE
        : Math.min(Math.max(requestedSize, MIN_QRCODE_SIZE), MAX_QRCODE_SIZE);

    // Verify on JORFSearch before generation
    let verifyOnJORFSearch = parseBooleanParam(req.query.verify, true);

    // Type of follow: name, function_tag, organisation
    let followType: FollowType | undefined;

    // name for people
    const name = singleQueryValue(req.query.name) ?? "";
    if (name.length > 0) {
      if (!isValidPersonName(name))
        return res.status(400).json({ error: INVALID_NAME_ERROR });
      followType = "people";
      // A JOEL-branded image only ever shows a name JORFSearch knows; offline
      // generation stays available in development.
      if (!isDev) verifyOnJORFSearch = true;
    }

    // organisation
    const organisation_id = organisationIdParam(req.query) ?? "";
    if (organisation_id.length > 0) {
      if (followType != undefined)
        return res.status(400).json({
          error:
            "Parameters people, function_tag and organisations are exclusive.",
        });
      if (!isValidWikidataId(organisation_id))
        return res.status(400).json({ error: INVALID_ORGANISATION_ERROR });
      followType = "organisation";
      verifyOnJORFSearch = true; // must verify to get the name from JORF
    }

    // function_tag
    const function_tag = singleQueryValue(req.query.function_tag) ?? "";
    if (function_tag.length > 0) {
      if (followType != undefined)
        return res.status(400).json({
          error:
            "Parameters people, function_tag and organisations are exclusive.",
        });
      if (!isValidFunctionTag(function_tag))
        return res.status(400).json({ error: INVALID_TAG_ERROR });
      followType = "function_tag";
    }

    let followLabel;
    let qr_url;
    switch (followType) {
      case "people": {
        let prenomNom = name;
        if (verifyOnJORFSearch) {
          const JORFResult = await callJORFSearchPeople(name);
          if (JORFResult.length === 0)
            return res.status(400).json({
              error: "No result found on JORFSearch for this person.",
            });
          prenomNom = `${JORFResult[0].prenom} ${JORFResult[0].nom}`;
        }
        qr_url = `${APP_URL}?name=${encodeURIComponent(prenomNom)}`;
        followLabel = prenomNom;
        break;
      }

      case "organisation": {
        if (!verifyOnJORFSearch && !organisation_id.startsWith("Q"))
          return res.status(400).json({
            error:
              "Verification is mandatory when fetching organisation with WikidataId.",
          });
        if (verifyOnJORFSearch) {
          const JORFResult =
            await callJORFSearchOrganisationByWikidataId(organisation_id);
          if (JORFResult.length === 0)
            return res.status(400).json({
              error: "No result found on JORFSearch for this organisation.",
            });
          if (JORFResult.length > 1)
            return res
              .status(400)
              .json({ error: "Too many results found on JORFSearch." });
          qr_url = `${APP_URL}?organisation_id=${encodeURIComponent(organisation_id)}`;
          followLabel = JORFResult[0].name;
        }
        break;
      }

      case "function_tag": {
        if (verifyOnJORFSearch) {
          const JORFResult = await callJORFSearchTag(function_tag);
          if (JORFResult.length === 0)
            return res
              .status(400)
              .json({ error: "No result found on JORFSearch." });
        }
        qr_url = `${APP_URL}?function_tag=${encodeURIComponent(function_tag)}`;
        followLabel = functionTagLabel(function_tag);
        break;
      }
    }
    if (!qr_url)
      return res.status(400).json({
        error: "qr_url not initialized",
      });

    holdsRenderSlot = qrLimit.tryAcquire();
    if (!holdsRenderSlot)
      return res
        .status(503)
        .set("Retry-After", "2")
        .json({ error: "Too many QR codes are being generated. Try again." });

    const qrBuffer = await generateQrWithLogo(qr_url, {
      qrSize: qr_code_size,
    });

    res.set("Content-Type", "image/png");

    if (!frameEnabled) {
      res.send(qrBuffer);
      return;
    }

    /* 2) métadonnées du template ------------------------------------------ */
    const frame = sharp(FRAME_PATH);
    const { width: frameW, height: frameH } = await frame.metadata();

    /* 3) coordonnées du QR (centre bas) ----------------------------------- */
    const left = Math.round((frameW - qr_code_size) / 2);
    const top = Math.round(frameH * 0.45); // ~55 % de hauteur

    /* 4) overlay SVG pour le texte dynamique ------------------------------ */
    const label = fitLabel(followLabel ?? "", frameW - 2 * LABEL_SIDE_MARGIN);
    const textSvg = `
    <svg width="${String(frameW)}" height="${String(LABEL_HEIGHT)}"
         viewBox="0 0 ${String(frameW)} ${String(LABEL_HEIGHT)}" xmlns="http://www.w3.org/2000/svg">
      <defs>
        <style>
          @font-face {
            font-family: '${FONT_FAMILY}';
            src: url('data:font/ttf;base64,${FONT_BASE64}') format('truetype');
            font-weight: 700;
            font-style: normal;
          }

          .label {
            font-family: '${FONT_FAMILY}', sans-serif;
            font-weight: 700;
            font-size: ${String(label.fontSize)};
            fill: ${TEXT_COLOR};
          }
        </style>
      </defs>

      <text x="50%" y="70%" dominant-baseline="middle" text-anchor="middle" class="label" ${
        followLabel ? "" : 'style="display: none;"'
      }>
        ${escapeXml(label.text)}
      </text>
    </svg>`;
    const textBuffer = Buffer.from(textSvg);

    /* 5) composition finale ----------------------------------------------- */
    const outputBuffer = await frame
      .composite([
        { input: qrBuffer, left, top }, // QR
        { input: textBuffer, left: 0, top: Math.round(frameH * 0.35) }, // ligne texte
      ])
      .png()
      .toBuffer();

    res.set("Content-Type", "image/png");
    res.send(outputBuffer);

    switch (followType) {
      case "people":
        umami.log({ event: "/qr-people" });
        break;
      case "organisation":
        umami.log({ event: "/qr-organisation" });
        break;
      case "function_tag":
        umami.log({ event: "/qr-tag" });
        break;
    }
  } catch (err) {
    if (err instanceof UpstreamUnavailableError) {
      sendUnavailable(res, err);
      return;
    }
    console.error("QR API error:", err);
    res.status(500).json({ error: "QR code generation failed." });
  } finally {
    if (holdsRenderSlot) qrLimit.release();
  }
});

app.get("/", async (req, res) => {
  try {
    let content = INDEX_PAGE_CONTENT;

    let followType: FollowType | undefined;
    let followArg = null; // to be sent to the start command
    let followLabel = null;

    let qr_url: string | null = null;

    const verifyOnJORFSearch = parseBooleanParam(req.query.verify, true);

    if (req.query.name != undefined) {
      followArg = singleQueryValue(req.query.name) ?? "";
      if (!isValidPersonName(followArg))
        return res.status(400).json({ error: INVALID_NAME_ERROR });
      followType = "people";

      if (verifyOnJORFSearch) {
        const JORFResult = await callJORFSearchPeople(followArg);
        if (JORFResult.length === 0)
          return res.status(400).json({
            error: "No result found on JORFSearch for this person.",
          });
        followArg = `${JORFResult[0].prenom} ${JORFResult[0].nom}`;
        qr_url = APP_URL_QR + "?name=" + encodeURIComponent(followArg);
      }
      followLabel = followArg;
    }

    const organisation_id = organisationIdParam(req.query);
    if (organisation_id != undefined) {
      followArg = organisation_id;
      if (!isValidWikidataId(followArg))
        return res.status(400).json({ error: INVALID_ORGANISATION_ERROR });
      if (followType != undefined)
        return res.status(400).json({
          error:
            "Parameters people, function_tag and organisations are exclusive.",
        });
      if (!verifyOnJORFSearch && followArg.startsWith("Q")) {
        return res.status(400).json({
          error:
            "Verification is mandatory when fetching organisation with WikidataId.",
        });
      }
      if (verifyOnJORFSearch) {
        const JORFResult =
          await callJORFSearchOrganisationByWikidataId(followArg);
        if (JORFResult.length === 0)
          return res.status(400).json({
            error: "No result found on JORFSearch for this organisation.",
          });
        if (JORFResult.length > 1)
          return res
            .status(400)
            .json({ error: "Too many results found on JORFSearch." });
        followArg = JORFResult[0].id;
        followLabel = JORFResult[0].name;
      }
      followType = "organisation";

      qr_url = APP_URL_QR + "?organisation_id=" + encodeURIComponent(followArg);
    }

    if (req.query.function_tag != undefined) {
      followArg = singleQueryValue(req.query.function_tag) ?? "";
      if (!isValidFunctionTag(followArg))
        return res.status(400).json({ error: INVALID_TAG_ERROR });
      if (followType != undefined)
        return res.status(400).json({
          error:
            "Parameters people, function_tag and organisations are exclusive.",
        });
      if (verifyOnJORFSearch) {
        const JORFResult = await callJORFSearchTag(followArg);
        if (JORFResult.length === 0)
          return res
            .status(400)
            .json({ error: "No result found on JORFSearch." });
      }
      followType = "function_tag";
      qr_url = APP_URL_QR + "?function_tag=" + encodeURIComponent(followArg);
      followLabel = functionTagLabel(followArg);
    }

    // Hide the QR code if already on mobile
    let isMobile =
      /Android|webOS|iPhone|iPad|iPod|BlackBerry|IEMobile|Opera Mini/i.test(
        req.get("user-agent") ?? "",
      );

    if (!qr_url) {
      if (isDev) {
        isMobile = true;
        followLabel = "Sample label";
      } else {
        res.redirect(encodeURI(HOME_WEBSITE_URL));
        return;
      }
    }

    if (!isMobile && qr_url)
      content = content.replace(
        "{QRCODE_BLOCK}",
        `
          <div
              class="max-w-md mx-auto mt-5 sm:flex sm:justify-center md:mt-8"
          >
          <img id="qrcode" class="qrcode" alt="QR code" src="${escapeHtmlAttr(qr_url + "&frame=false")}" />
              </div>`,
      );
    else content = content.replace("{QRCODE_BLOCK}", "");

    if (followLabel == null)
      return res.status(400).json({ error: "Follow label not found." });

    // Show the display name
    content = content.replace("{BASE_URL}", APP_URL);

    let startCommand = null;

    followArg ??= ""; // for the TypeScript check only
    switch (followType) {
      case "people":
        startCommand = "Rechercher " + followArg;
        umami.log({ event: "/link-people" });
        break;
      case "organisation":
        startCommand = "SuivreO " + followArg;
        umami.log({ event: "/link-organisation" });
        break;
      case "function_tag":
        startCommand = "SuivreF " + followArg;
        umami.log({ event: "/link-tag" });
        break;

      default:
        umami.log({ event: "/link-default" });
        res.redirect(HOME_WEBSITE_URL);
        return;
    }

    const smoothFlowCommand = startCommand.replace("Suivre", "Rechercher"); // flow is prettier with "Rechercher"

    content = content.replace(
      "{WHATSAPP_BLOCK}",
      hasWhatsapp ? WHATSAPP_BLOCK : "",
    );
    content = content.replace(
      "{TELEGRAM_BLOCK}",
      hasTelegram ? TELEGRAM_BLOCK : "",
    );
    content = content.replace("{MATRIX_BLOCK}", hasMatrix ? MATRIX_BLOCK : "");

    content = content.replace("{TCHAP_BLOCK}", hasTchap ? TCHAP_BLOCK : "");

    if (whatsappLinkBase) {
      const whatsappLink = `${encodeURI(whatsappLinkBase)}${encodeURIComponent(` ${smoothFlowCommand}`)}`;
      content = fillMarker(
        content,
        "{WHATSAPP_LINK}",
        escapeHtmlAttr(whatsappLink),
      );
    }

    if (telegramLinkBase) {
      const telegramLink = `${encodeURI(telegramLinkBase)}${encodeURIComponent(` ${smoothFlowCommand}`)}`;
      content = fillMarker(
        content,
        "{TELEGRAM_LINK}",
        escapeHtmlAttr(telegramLink),
      );
    }

    if (matrixLinkBase) {
      content = content.replace("{MATRIX_LINK}", matrixLinkBase);
    }

    if (tchapLinkBase) {
      content = content.replace("{TCHAP_LINK}", tchapLinkBase);
    }

    // Names from JORFSearch go in last, so no marker text inside them is
    // ever replaced.
    content = fillMarker(
      content,
      "{PAGE_TITLE}",
      escapeHtmlText(
        followArg
          ? fillMarker(PAGE_TITLE_WITH_NAME, "{NAME}", followLabel)
          : PAGE_TITLE_DEFAULT,
      ),
    );
    content = fillMarker(
      content,
      "{FOLLOW_LABEL}",
      escapeHtmlText(followLabel),
    );

    res.type("html").send(content);
  } catch (err) {
    if (err instanceof UpstreamUnavailableError) {
      sendUnavailable(res, err);
      return;
    }
    console.error("QR API error:", err);
    res.status(500).json({ error: "Page generation failed." });
  }
});

app.get("/whatsapp", (req, res) => {
  umami.log({ event: "/link-whatsapp" });
  if (whatsappLinkBase == null) {
    console.log("Missing whatsappLinkBase");
    res.redirect(HOME_WEBSITE_URL);
    return;
  }
  res.redirect(encodeURI(whatsappLinkBase));
});

app.get("/matrix", (req, res) => {
  umami.log({ event: "/link-matrix" });
  if (matrixLinkBase == null) {
    console.log("Missing matrixLinkBase");
    res.redirect(HOME_WEBSITE_URL);
    return;
  }
  res.redirect(encodeURI(matrixLinkBase));
});

app.get("/tchap", (req, res) => {
  umami.log({ event: "/link-tchap" });
  if (tchapLinkBase == null) {
    console.log("Missing tchapLinkBase");
    res.redirect(HOME_WEBSITE_URL);
    return;
  }
  res.redirect(encodeURI(tchapLinkBase));
});

app.get("/telegram", (req, res) => {
  umami.log({ event: "/link-telegram" });
  if (telegramLinkBase == null) {
    console.log("Missing telegramLinkBase");
    res.redirect(HOME_WEBSITE_URL);
    return;
  }
  res.redirect(encodeURI(telegramLinkBase));
});

app.get("/signal", (req, res) => {
  umami.log({ event: "/link-signal" });
  // eslint-disable-next-line @typescript-eslint/no-unnecessary-condition
  if (signalLinkBase == null) {
    console.log("Missing signalLinkBase:");
    res.redirect(HOME_WEBSITE_URL);
    return;
  }
  res.redirect(encodeURI(signalLinkBase));
});

app.get("/status", (req, res) => {
  res.type("text/plain").send("JOEL QR server is running.");
});

/**
 * The organisation id of a request, in upper case.
 *
 * QR codes in circulation carry it as `organisation`, links as
 * `organisation_id`.
 */
function organisationIdParam(query: express.Request["query"]) {
  return singleQueryValue(
    query.organisation_id ?? query.organisation,
  )?.toUpperCase();
}

function sendUnavailable(
  res: express.Response,
  err: UpstreamUnavailableError,
): void {
  console.error("JORFSearch unavailable:", err.message);
  umami.log({ event: "/jorfsearch-error" });
  res
    .status(503)
    .set("Retry-After", "60")
    .json({ error: "JORFSearch is not responding. Try again in a minute." });
}

/** Replace a template marker, keeping `$` sequences in the value literal. */
function fillMarker(template: string, marker: string, value: string): string {
  return template.replace(marker, () => value);
}

async function generateQrWithLogo(
  qr_url: string,
  {
    qrSize = DEFAULT_QRCODE_SIZE,
    margin = 1,
    dark = "#000000",
    light = "#ffffff",
    logoPath = path.resolve(__dirname, "logo_round.png"),
    logoScale = 0.45, // slightly smaller without a white plate
  } = {},
) {
  // 1) QR buffer
  const qrBuffer = await QRCode.toBuffer(qr_url, {
    errorCorrectionLevel: "H",
    type: "png",
    width: qrSize,
    margin,
    color: { dark, light },
  });

  // 2) Transparent logo buffer at target size (keep alpha!)
  const targetLogoWidth = Math.floor(qrSize * logoScale);
  const logoBuf = await sharp(logoPath)
    .resize({ width: targetLogoWidth, fit: "inside" })
    .png() // preserve transparency
    .toBuffer();

  const logoMeta = await sharp(logoBuf).metadata();

  // 3) Center the logo directly onto the QR

  const left = Math.floor((qrSize - logoMeta.width) / 2);

  const top = Math.floor((qrSize - logoMeta.height) / 2);

  return await sharp(qrBuffer)
    .composite([{ input: logoBuf, left, top }]) // no background
    .png()
    .toBuffer();
}
