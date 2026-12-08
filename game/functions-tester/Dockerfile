FROM node:22-alpine

WORKDIR /app

COPY package*.json ./
RUN npm ci

COPY server.js function-descriptions.json ./
COPY web ./web
RUN npm run build:client

ENV NODE_ENV=production
ENV APP_PORT=3000
EXPOSE 3000

USER node
CMD ["node", "server.js"]
