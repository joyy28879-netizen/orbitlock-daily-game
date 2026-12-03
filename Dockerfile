FROM node:22-alpine

WORKDIR /app

COPY package.json devvit.json server.mjs ./
COPY lib ./lib
COPY public ./public
COPY src ./src

ENV NODE_ENV=production
ENV HOST=0.0.0.0
ENV PORT=3196

EXPOSE 3196

CMD ["node", "server.mjs"]
