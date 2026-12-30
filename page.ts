import { escapeHtmlAttr, escapeHtmlText } from "./escape.ts";
import { pageStatistics } from "./umami.ts";

export type FollowType = "people" | "function_tag" | "organisation";

export type AppName = "Tchap" | "WhatsApp" | "Signal" | "Telegram" | "Matrix";

export interface AppLink {
  name: AppName;
  url: string;
  /** Whether the link opens a conversation with the message already typed. */
  prefilled: boolean;
}

export interface FollowPage {
  type: FollowType;
  label: string;
  /** What the visitor sends to the bot. */
  message: string;
  apps: AppLink[];
  /** Address of the page itself, encoded in the QR code. */
  pageUrl: string;
  qrPath: string;
}

export interface ErrorPage {
  title: string;
  text: string;
  /** What the visitor can do next: search in JOEL, or load the page again. */
  action: "open-app" | "retry";
}

const SITE_URL = "https://www.joel-officiel.fr";

const INTRO =
  "JOEL est un robot gratuit. Chaque matin, il consulte le Journal officiel, où l'État publie ses décisions.";
const FOLLOW_BUTTON = "<strong>🔎&nbsp;Suivre</strong>";
const REACTION_HINT =
  "Sur Tchap et Matrix, ce choix s'affiche en réaction sous le message.";
const POLL_HINT =
  "Sur Signal, il s'affiche dans un sondage&nbsp;: votez pour lui.";

interface FollowTexts {
  kind: string;
  lead: string;
  summary: string;
  messageNote?: string;
  lastTitle: string;
  lastText: string;
  /** Whether the visitor has to pick an option in the reply of the bot. */
  hasChoice?: boolean;
  note?: string;
}

const TEXTS: Record<FollowType, FollowTexts> = {
  people: {
    kind: "Suivre une personne au Journal officiel",
    lead: `${INTRO} Il vous écrit si cette personne y est citée&nbsp;: nomination, promotion, départ, décoration…`,
    summary: `Envoyez le message proposé, puis touchez ${FOLLOW_BUTTON} dans la réponse de JOEL.`,
    lastTitle: "Touchez «&nbsp;Suivre&nbsp;»",
    lastText: `JOEL se présente, puis affiche les dernières publications à ce nom. Si c'est la bonne personne, touchez ${FOLLOW_BUTTON}. Sans cela, vous ne recevrez pas d'alerte.`,
    hasChoice: true,
    note: "Si une autre personne porte le même nom, vous recevrez aussi ses alertes.",
  },
  organisation: {
    kind: "Suivre une organisation au Journal officiel",
    lead: `${INTRO} Il vous écrit si une nomination, une promotion ou un départ concerne cette organisation.`,
    summary: `Envoyez le message proposé, puis touchez ${FOLLOW_BUTTON} dans la réponse de JOEL.`,
    messageNote:
      "Le code qui commence par Q désigne cette organisation&nbsp;: gardez-le tel quel.",
    lastTitle: "Touchez «&nbsp;Suivre&nbsp;»",
    lastText: `JOEL se présente, puis affiche l'organisation. Touchez ${FOLLOW_BUTTON}. Sans cela, vous ne recevrez pas d'alerte.`,
    hasChoice: true,
  },
  function_tag: {
    kind: "Suivre une fonction au Journal officiel",
    lead: `${INTRO} Il vous écrit si une décision sur une personne concerne cette fonction.`,
    summary: "Envoyez le message proposé&nbsp;: le suivi commence aussitôt.",
    lastTitle: "C'est fait",
    lastText:
      "JOEL se présente, puis répond «&nbsp;Vous suivez maintenant la fonction&nbsp;», suivi de son nom.",
  },
};

/** Deferred scripts run in order: the filter exists before Umami needs it. */
function statisticsScripts(): string {
  if (!pageStatistics) return "";
  const { origin, websiteId } = pageStatistics;
  return `<script src="/assets/stats.js" defer></script>
    <script
      defer
      src="${escapeHtmlAttr(origin)}/script.js"
      data-website-id="${escapeHtmlAttr(websiteId)}"
      data-exclude-search="true"
      data-before-send="removePersonalData"
    ></script>`;
}

function layout(title: string, head: string, main: string): string {
  return `<!doctype html>
<html lang="fr">
  <head>
    <meta charset="UTF-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1.0" />
    <title>${escapeHtmlText(title)}</title>
    ${head}
    <link rel="apple-touch-icon" sizes="180x180" href="/apple-touch-icon.png" />
    <link rel="icon" type="image/png" sizes="32x32" href="/favicon-32x32.png" />
    <link rel="icon" type="image/png" sizes="16x16" href="/favicon-16x16.png" />
    <link rel="stylesheet" href="/assets/page.css" />
    ${statisticsScripts()}
  </head>
  <body>
    <header>
      <a class="logo" href="${SITE_URL}/" aria-label="JOEL, accueil du site"
        ><span>JO</span><span>ÉL</span></a
      >
    </header>
    <main>
${main}
    </main>
    <footer>
      <ul>
        <li><a href="${SITE_URL}/">Découvrir JOEL</a></li>
        <li>
          <a href="${SITE_URL}/politique-confidentialite.html"
            >Politique de confidentialité</a
          >
        </li>
        <li>
          <a href="${SITE_URL}/conditions-generales-utilisation.html"
            >Conditions d'utilisation</a
          >
        </li>
        <li><a href="https://github.com/fabrahaingo/joel">Code source</a></li>
      </ul>
    </footer>
  </body>
</html>
`;
}

function appItem({ name, url, prefilled }: AppLink): string {
  const audience = name === "Tchap" ? "agents publics, " : "";
  // These apps open without the message: the page stays open in its own tab,
  // so that the visitor can come back to copy it.
  const attributes = prefilled
    ? ""
    : ' target="_blank" rel="noopener" data-copy';
  const hint = prefilled
    ? "message déjà écrit"
    : `${audience}<span class="copy-hint">message à coller</span>`;
  return `            <li>
              <a href="${escapeHtmlAttr(url)}"${attributes}>
                <img src="/assets/${name.toLowerCase()}.svg" alt="" width="32" height="32" />
                <span>${name} <small>${hint}</small></span>
              </a>
            </li>`;
}

export function renderFollowPage(page: FollowPage): string {
  const texts = TEXTS[page.type];
  const hasSignal = page.apps.some(({ name }) => name === "Signal");
  const choiceHint = hasSignal
    ? `${REACTION_HINT} ${POLL_HINT}`
    : REACTION_HINT;
  const title = `Suivre ${page.label} avec JOEL`;
  const description =
    "Recevez gratuitement une alerte dans votre messagerie quand une nomination, une promotion ou un départ paraît au Journal officiel.";
  const origin = new URL(page.pageUrl).origin;

  return layout(
    title,
    `<meta name="description" content="${escapeHtmlAttr(description)}" />
    <meta property="og:type" content="website" />
    <meta property="og:url" content="${escapeHtmlAttr(page.pageUrl)}" />
    <meta property="og:title" content="${escapeHtmlAttr(title)}" />
    <meta property="og:description" content="${escapeHtmlAttr(description)}" />
    <meta property="og:image" content="${escapeHtmlAttr(origin)}/logo_round.png" />
    <meta name="twitter:card" content="summary" />
    <script src="/assets/page.js" defer></script>`,
    `      <p class="kind">${texts.kind}</p>
      <h1>${escapeHtmlText(page.label)}</h1>
      <p class="lead">${texts.lead}</p>
      <div class="columns">
        <ol class="steps">
          <li>
            <h2>Choisissez votre messagerie</h2>
            <p>${texts.summary}</p>
            <ul class="apps">
${page.apps.map(appItem).join("\n")}
            </ul>
          </li>
          <li>
            <h2>Envoyez ce message</h2>
            <div class="message">
              <code id="message">${escapeHtmlText(page.message)}</code>
              <button id="copy" type="button" hidden>Copier</button>
              <span id="copy-status" role="status"></span>
            </div>
            <p>
              Sur WhatsApp et Telegram, il est déjà écrit, après «&nbsp;Bonjour
              JOEL!&nbsp;»&nbsp;: envoyez-le sans le modifier. Sur ${hasSignal ? "Signal, " : ""}Tchap
              et Matrix, démarrez une conversation avec JOEL, puis collez-le.
            </p>
            ${texts.messageNote ? `<p>${texts.messageNote}</p>` : ""}
          </li>
          <li>
            <h2>${texts.lastTitle}</h2>
            <p>${texts.lastText}${texts.hasChoice ? ` ${choiceHint}` : ""}</p>
          </li>
        </ol>
        <aside class="scan">
          <h2>Continuer sur votre téléphone</h2>
          <img
            src="${escapeHtmlAttr(page.qrPath)}"
            alt="QR code qui ouvre cette page sur un téléphone"
            width="200"
            height="200"
            loading="lazy"
          />
          <p>Scannez ce code avec l'appareil photo.</p>
        </aside>
      </div>
      <div class="note">
        ${texts.note ? `<p>${texts.note}</p>` : ""}
        <p>
          Sur WhatsApp, JOEL envoie parfois une courte notification à la place
          de l'alerte&nbsp;: répondez-y pour la recevoir.
        </p>
      </div>`,
  );
}

/** `apps` are the configured apps, offered when the visitor can search there. */
export function renderErrorPage(
  { title, text, action }: ErrorPage,
  apps: AppName[],
): string {
  const next =
    action === "retry"
      ? '<p><a class="btn" href="">Réessayer</a></p>'
      : `<h2>Ouvrir JOEL</h2>
      <ul class="apps">
${apps
  .map(
    (name) => `        <li>
          <a href="/${name.toLowerCase()}">
            <img src="/assets/${name.toLowerCase()}.svg" alt="" width="32" height="32" />
            <span>${name}</span>
          </a>
        </li>`,
  )
  .join("\n")}
      </ul>`;

  return layout(
    `${title} | JOEL`,
    "",
    `      <h1>${escapeHtmlText(title)}</h1>
      <p class="lead">${escapeHtmlText(text)}</p>
      ${next}`,
  );
}
