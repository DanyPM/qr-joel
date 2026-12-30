import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import test from "node:test";

test("the server does not start when no messenger is usable", () => {
  const { status, stderr } = spawnSync(
    process.execPath,
    [
      "--experimental-strip-types",
      "--input-type=module",
      "--eval",
      `await import(${JSON.stringify(new URL("../app.ts", import.meta.url).href)})`,
    ],
    {
      encoding: "utf8",
      env: {
        ...process.env,
        NODE_ENV: "development",
        TELEGRAM_BOT_NAME: "",
        WHATSAPP_BOT_PHONE_NUMBER: "",
        MATRIX_BOT_USERNAME: "",
        TCHAP_BOT_USERNAME: "",
        SIGNAL_CONTACT_LINK: "joel.01",
      },
    },
  );
  assert.notEqual(status, 0);
  assert.match(stderr, /Missing messenger configuration/);
});
