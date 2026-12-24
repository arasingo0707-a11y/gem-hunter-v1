FROM node:22-alpine
WORKDIR /app
COPY package.json upgrade-v17.sh upgrade-v18.sh upgrade-v19.sh upgrade-v110.sh upgrade-v111.sh upgrade-v112.sh upgrade-v113.sh upgrade-v114.sh upgrade-v115.sh upgrade-v116.sh upgrade-v117.sh upgrade-v118.sh upgrade-v119.sh upgrade-v120.sh ./
COPY src ./src
COPY fixtures ./fixtures
RUN mkdir /app/data && chown -R node:node /app
USER node
CMD ["node","src/launcher.mjs"]
