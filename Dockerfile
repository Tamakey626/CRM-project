FROM node:22-bookworm-slim

WORKDIR /usr/src/app

RUN chown -R node:node /usr/src/app
USER node

COPY --chown=node:node package*.json ./
RUN npm install --omit=dev --legacy-peer-deps

COPY --chown=node:node . .

EXPOSE 4004

CMD [ "npm", "run", "start" ]
