import { app, APP_URL, PORT } from "./app.ts";

const server = app.listen(PORT, () => {
  console.log(`📱 Try: ${APP_URL}`);
});

// Node ignores SIGTERM by default when it runs as PID 1 in a container.
process.on("SIGTERM", () => {
  server.close(() => process.exit(0));
  server.closeIdleConnections();
});

console.log(`QR: JOEL gateway started successfully \u{2705}`);
