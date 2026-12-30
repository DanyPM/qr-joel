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
import umami, { pageStatistics } from "./umami.ts";
import fs from "fs/promises";
import { ConcurrencyLimit } from "./concurrency.ts";
import { functionTagLabel, isKnownFunctionTag } from "./functionTags.ts";
import { UpstreamUnavailableError } from "./jorf/client.ts";
import { fitLabel } from "./label.ts";
import { renderErrorPage, renderFollowPage } from "./page.ts";
import type { AppLink, ErrorPage, FollowType } from "./page.ts";
import { escapeXml } from "./escape.ts";
import {
  isValidFunctionTag,
  isValidPersonName,
  isValidWikidataId,
  parseBooleanParam,
  signalContactLink,
  singleQueryValue,
} from "./validate.ts";

export const app = express();

const {
  TELEGRAM_BOT_NAME,
  WHATSAPP_BOT_PHONE_NUMBER,
  MATRIX_BOT_USERNAME,
  TCHAP_BOT_USERNAME,
  SIGNAL_CONTACT_LINK,
} = process.env;

const isDev = process.env.NODE_ENV === "development";

const devPort = 8080;

export const PORT = isDev ? devPort : 3000;

const HOME_WEBSITE_URL = "https://www.joel-officiel.fr";
export const APP_URL = isDev
  ? `http://localhost:${String(PORT)}`
  : "https://links.joel-officiel.fr";

const whatsappLinkBase = WHATSAPP_BOT_PHONE_NUMBER
  ? `https://wa.me/${WHATSAPP_BOT_PHONE_NUMBER}?text=Bonjour JOEL!`
  : null;
const hasWhatsapp = whatsappLinkBase != null;

const telegramLinkBase = TELEGRAM_BOT_NAME
  ? `https://t.me/${TELEGRAM_BOT_NAME}?text=Bonjour JOEL!`
  : null;
const hasTelegram = telegramLinkBase != null;

const matrixLinkBase = MATRIX_BOT_USERNAME
  ? `https://matrix.to/#/@${MATRIX_BOT_USERNAME}`
  : null;
const hasMatrix = matrixLinkBase != null;

const tchapLinkBase = TCHAP_BOT_USERNAME
  ? `https://www.tchap.gouv.fr/#/user/@${TCHAP_BOT_USERNAME}`
  : null;
const hasTchap = tchapLinkBase != null;

const signalLinkBase = signalContactLink(SIGNAL_CONTACT_LINK);
const hasSignal = signalLinkBase != null;
if (SIGNAL_CONTACT_LINK && !hasSignal)
  console.error(
    "SIGNAL_CONTACT_LINK is not a valid Signal contact link: Signal is off",
  );

if (!hasTelegram && !hasWhatsapp && !hasMatrix && !hasTchap && !hasSignal) {
  throw new Error(
    "Missing messenger configuration. Set TELEGRAM_BOT_NAME, WHATSAPP_BOT_PHONE_NUMBER, SIGNAL_CONTACT_LINK, MATRIX_BOT_USERNAME or TCHAP_BOT_USERNAME environment variables.",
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

const STATISTICS_SOURCES = ["'self'", pageStatistics?.origin ?? ""]
  .join(" ")
  .trim();

app.disable("x-powered-by");

app.use((_req, res, next) => {
  res.set({
    "Content-Security-Policy": [
      "default-src 'self'",
      "base-uri 'none'",
      "form-action 'none'",
      "frame-ancestors 'none'",
      "object-src 'none'",
      `script-src ${STATISTICS_SOURCES}`,
      `connect-src ${STATISTICS_SOURCES}`,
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
];
for (const file of PUBLIC_FILES) {
  app.get(`/${file}`, (_req, res) => {
    res.sendFile(file, { root: __dirname });
  });
}

app.use(
  "/assets",
  express.static(path.join(__dirname, "assets"), {
    index: false,
    maxAge: "1h",
  }),
);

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
      if (
        !isValidFunctionTag(function_tag) ||
        !isKnownFunctionTag(function_tag)
      )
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

const ERROR_PAGES = {
  invalidLink: {
    title: "Ce lien ne fonctionne pas",
    text: "Il est peut-être incomplet. Demandez un nouveau lien à la personne qui vous l'a envoyé, ou cherchez vous-même dans JOEL.",
    action: "open-app",
  },
  invalidName: {
    title: "Ce lien ne fonctionne pas",
    text: "Le nom qu'il contient est incomplet ou mal écrit. Demandez un nouveau lien à la personne qui vous l'a envoyé, ou cherchez vous-même dans JOEL.",
    action: "open-app",
  },
  unknownPerson: {
    title: "Aucune publication trouvée à ce nom",
    text: "Le nom est peut-être mal écrit, ou cette personne n'est pas encore citée au Journal officiel. Vous pouvez quand même la suivre. Dans JOEL, touchez «\u00a0👨‍💼\u00a0Nominations\u00a0», envoyez son prénom et son nom, puis touchez «\u00a0🕵️\u00a0Suivi manuel\u00a0».",
    action: "open-app",
  },
  unknownOrganisation: {
    title: "Organisation introuvable",
    text: "Cette organisation n'apparaît pas dans les données du Journal officiel. Dans JOEL, touchez «\u00a0🏛️\u00a0Organisations\u00a0» pour la chercher par son nom.",
    action: "open-app",
  },
  unknownFunction: {
    title: "Fonction introuvable",
    text: "JOEL ne connaît pas cette fonction. Touchez «\u00a0💼\u00a0Fonctions\u00a0» dans JOEL pour voir la liste complète.",
    action: "open-app",
  },
  unavailable: {
    title: "Recherche momentanément indisponible",
    text: "Le service qui fournit les publications ne répond pas. Réessayez dans une minute.",
    action: "retry",
  },
  failure: {
    title: "Une erreur est survenue",
    text: "La page n'a pas pu s'afficher. Réessayez dans quelques minutes.",
    action: "retry",
  },
  notFound: {
    title: "Page introuvable",
    text: "Cette page n'existe pas ou a été déplacée. Vous pouvez ouvrir JOEL directement.",
    action: "open-app",
  },
} satisfies Record<string, ErrorPage>;

function sendErrorPage(
  res: express.Response,
  status: number,
  page: ErrorPage,
): void {
  const apps = appLinks("").map((app) => app.name);
  res.status(status).type("html").send(renderErrorPage(page, apps));
}

/** Links to every configured app, with the message typed where possible. */
function appLinks(message: string): AppLink[] {
  const typed = encodeURIComponent(` ${message}`);
  const links: AppLink[] = [];
  if (tchapLinkBase)
    links.push({ name: "Tchap", url: tchapLinkBase, prefilled: false });
  if (whatsappLinkBase)
    links.push({
      name: "WhatsApp",
      url: encodeURI(whatsappLinkBase) + typed,
      prefilled: true,
    });
  if (signalLinkBase)
    links.push({ name: "Signal", url: signalLinkBase, prefilled: false });
  if (telegramLinkBase)
    links.push({
      name: "Telegram",
      url: encodeURI(telegramLinkBase) + typed,
      prefilled: true,
    });
  if (matrixLinkBase)
    links.push({ name: "Matrix", url: matrixLinkBase, prefilled: false });
  return links;
}

app.get("/", async (req, res) => {
  const { name, function_tag } = req.query;
  const organisationId = organisationIdParam(req.query);
  const nbFollows = [name, organisationId, function_tag].filter(
    (value) => value !== undefined,
  ).length;

  if (nbFollows === 0) {
    umami.log({ event: "/link-default" });
    res.redirect(HOME_WEBSITE_URL);
    return;
  }
  if (nbFollows > 1) {
    sendErrorPage(res, 400, ERROR_PAGES.invalidLink);
    return;
  }

  try {
    let type: FollowType;
    let label: string;
    let message: string;
    let query: string;

    if (name !== undefined) {
      const requested = singleQueryValue(name) ?? "";
      if (!isValidPersonName(requested)) {
        sendErrorPage(res, 400, ERROR_PAGES.invalidName);
        return;
      }
      const people = await callJORFSearchPeople(requested);
      if (people.length === 0) {
        sendErrorPage(res, 404, ERROR_PAGES.unknownPerson);
        return;
      }
      type = "people";
      label = `${people[0].prenom} ${people[0].nom}`;
      message = `Rechercher ${label}`;
      query = `name=${encodeURIComponent(label)}`;
      umami.log({ event: "/link-people" });
    } else if (organisationId !== undefined) {
      if (!isValidWikidataId(organisationId)) {
        sendErrorPage(res, 400, ERROR_PAGES.invalidLink);
        return;
      }
      const organisations =
        await callJORFSearchOrganisationByWikidataId(organisationId);
      if (organisations.length !== 1) {
        sendErrorPage(res, 404, ERROR_PAGES.unknownOrganisation);
        return;
      }
      type = "organisation";
      label = organisations[0].name;
      message = `RechercherO ${organisations[0].id}`;
      query = `organisation_id=${encodeURIComponent(organisations[0].id)}`;
      umami.log({ event: "/link-organisation" });
    } else {
      const tag = singleQueryValue(function_tag) ?? "";
      if (!isValidFunctionTag(tag)) {
        sendErrorPage(res, 400, ERROR_PAGES.invalidLink);
        return;
      }
      if (
        !isKnownFunctionTag(tag) ||
        (await callJORFSearchTag(tag)).length === 0
      ) {
        sendErrorPage(res, 404, ERROR_PAGES.unknownFunction);
        return;
      }
      type = "function_tag";
      label = functionTagLabel(tag);
      message = `RechercherF ${tag}`;
      query = `function_tag=${encodeURIComponent(tag)}`;
      umami.log({ event: "/link-tag" });
    }

    res.type("html").send(
      renderFollowPage({
        type,
        label,
        message,
        apps: appLinks(message),
        pageUrl: `${APP_URL}/?${query}`,
        qrPath: `/qrcode?${query}&frame=false&size=400`,
      }),
    );
  } catch (err) {
    if (err instanceof UpstreamUnavailableError) {
      logUnavailable(err);
      res.set("Retry-After", "60");
      sendErrorPage(res, 503, ERROR_PAGES.unavailable);
      return;
    }
    console.error("Page error:", err);
    sendErrorPage(res, 500, ERROR_PAGES.failure);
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
  if (signalLinkBase == null) {
    console.log("Missing signalLinkBase");
    res.redirect(HOME_WEBSITE_URL);
    return;
  }
  res.redirect(signalLinkBase);
});

app.get("/status", (req, res) => {
  res.type("text/plain").send("JOEL QR server is running.");
});

app.use((_req, res) => {
  sendErrorPage(res, 404, ERROR_PAGES.notFound);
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

function logUnavailable(err: UpstreamUnavailableError): void {
  console.error("JORFSearch unavailable:", err.message);
  umami.log({ event: "/jorfsearch-error" });
}

function sendUnavailable(
  res: express.Response,
  err: UpstreamUnavailableError,
): void {
  logUnavailable(err);
  res
    .status(503)
    .set("Retry-After", "60")
    .json({ error: "JORFSearch is not responding. Try again in a minute." });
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
