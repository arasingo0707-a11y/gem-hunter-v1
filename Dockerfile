FROM node:22-alpine
WORKDIR /app
COPY package.json ./
COPY src ./src
COPY fixtures ./fixtures
RUN mkdir /app/data && chown -R node:node /app
USER node
CMD ["node","src/launcher.mjs"]
