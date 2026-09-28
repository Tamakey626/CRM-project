FROM node:22-bookworm-slim AS ui-build

WORKDIR /build

COPY package*.json ./
COPY app/accessmanager/package.json app/accessmanager/
COPY app/adminmanager/package.json app/adminmanager/
COPY app/projectmanager/package.json app/projectmanager/
COPY app/resourceradar/package.json app/resourceradar/
RUN npm ci --legacy-peer-deps

COPY app ./app
RUN npm run build:ui


FROM node:22-bookworm-slim

WORKDIR /usr/src/app

RUN chown -R node:node /usr/src/app
USER node

COPY --chown=node:node package*.json ./
RUN npm ci --omit=dev --legacy-peer-deps

COPY --chown=node:node . .

COPY --from=ui-build --chown=node:node /build/app/projectmanager/dist ./app/projectmanager/dist
COPY --from=ui-build --chown=node:node /build/app/resourceradar/dist ./app/resourceradar/dist
COPY --from=ui-build --chown=node:node /build/app/accessmanager/dist ./app/accessmanager/dist
COPY --from=ui-build --chown=node:node /build/app/adminmanager/dist ./app/adminmanager/dist

EXPOSE 4004

CMD [ "npm", "run", "start" ]
