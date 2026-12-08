FROM node:22-alpine

WORKDIR /app

COPY package*.json ./
RUN npm ci --omit=dev

COPY server.js function-descriptions.json ./
COPY web ./web

ENV NODE_ENV=production
ENV APP_PORT=3000
EXPOSE 3000

USER node
CMD ["node", "server.js"]
