FROM node:24-slim AS builder

WORKDIR /app

COPY package*.json ./
RUN npm ci

COPY . .
RUN npm run build


FROM node:24-slim

WORKDIR /app

COPY package*.json ./
RUN npm ci --omit=dev

COPY --from=builder /app/dist ./dist
COPY --from=builder /app/main.html ./dist/main.html
COPY --from=builder /app/frame.png ./dist/frame.png
COPY --from=builder /app/DejaVuSans-Bold.ttf ./dist/DejaVuSans-Bold.ttf
COPY --from=builder /app/logo_round.png ./dist/logo_round.png
COPY --from=builder /app/apple-touch-icon.png ./dist/apple-touch-icon.png
COPY --from=builder /app/favicon-16x16.png ./dist/favicon-16x16.png
COPY --from=builder /app/favicon-32x32.png ./dist/favicon-32x32.png
COPY --from=builder /app/src/output.css ./dist/src/output.css

# Written at build time so the application never writes to its own directory:
# app.ts skips the write when FONTCONFIG_FILE is set.
ENV FONTCONFIG_FILE=/app/dist/fontconfig.conf
RUN printf '%s\n' \
      '<?xml version="1.0"?>' \
      '<!DOCTYPE fontconfig SYSTEM "fonts.dtd">' \
      '<fontconfig><dir>/app/dist</dir><cachedir>/tmp/fontconfig</cachedir></fontconfig>' \
      > "$FONTCONFIG_FILE"

ENV NODE_ENV=production

USER node

EXPOSE 3000

# The image has neither curl nor wget, so the probe uses Node.
HEALTHCHECK --interval=10s --timeout=5s --start-period=10s --retries=3 \
  CMD ["node", "-e", "fetch('http://127.0.0.1:3000/status').then((r) => process.exit(r.ok ? 0 : 1), () => process.exit(1))"]

CMD ["node", "dist/server.js"]
