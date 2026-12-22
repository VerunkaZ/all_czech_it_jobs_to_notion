FROM apify/actor-node:24 AS builder
COPY --chown=myuser:myuser package.json package-lock.json ./
RUN npm ci --include=dev --no-audit
COPY --chown=myuser:myuser tsconfig.json ./
COPY --chown=myuser:myuser src ./src
RUN npm run build

FROM apify/actor-node:24
COPY --chown=myuser:myuser package.json package-lock.json ./
RUN npm ci --omit=dev --omit=optional --no-audit
COPY --from=builder --chown=myuser:myuser /usr/src/app/dist ./dist
COPY --chown=myuser:myuser .actor/input_schema.json ./.actor/input_schema.json
CMD ["node", "dist/main.js"]
