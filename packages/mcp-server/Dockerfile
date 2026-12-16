FROM node:22-alpine
WORKDIR /app
COPY package.json server.mjs core.mjs recommend-score.mjs registry.snapshot.json playbooks.snapshot.json recommendations.snapshot.json pulse.snapshot.json guides.snapshot.json ./
USER node
CMD ["node", "server.mjs"]
