import axios from "axios";

const { UMAMI_HOST, UMAMI_ID } = process.env;

/** Umami settings for the script of the pages, absent when not configured. */
export const pageStatistics =
  UMAMI_HOST && UMAMI_ID
    ? { origin: `https://${UMAMI_HOST}`, websiteId: UMAMI_ID }
    : undefined;

export const log = (args: { event: UmamiEvent; data?: object }) => {
  if (process.env.NODE_ENV === "development") {
    console.log("Umami event", args.event);
    return;
  }

  const endpoint = `https://${String(process.env.UMAMI_HOST)}/api/send`;
  const payload = {
    payload: {
      hostname: process.env.UMAMI_HOST,
      website: process.env.UMAMI_ID,
      name: args.event,
      data: { ...args.data, messageApp: "qr-gateway" },
    },
    type: "event",
  };
  const options = {
    timeout: 5_000,
    headers: {
      "User-Agent":
        "Mozilla/5.0 (X11; Linux x86_64; rv:109.0) Gecko/20100101 Firefox/115.0",
    },
  };

  void axios.post(endpoint, payload, options).catch((error: unknown) => {
    console.log(error);
  });
};

export default {
  log,
};

export type UmamiEvent =
  | "/qr-people"
  | "/qr-organisation"
  | "/qr-tag"
  | "/qr-default"
  | "/link-people"
  | "/link-organisation"
  | "/link-tag"
  | "/link-default"
  | "/link-whatsapp"
  | "/link-matrix"
  | "/link-tchap"
  | "/link-signal"
  | "/link-telegram"
  | "/jorfsearch-request-people"
  | "/jorfsearch-request-people-formatted"
  | "/jorfsearch-request-tag"
  | "/jorfsearch-request-organisation"
  | "/jorfsearch-error";
