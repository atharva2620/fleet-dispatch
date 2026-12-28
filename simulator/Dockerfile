FROM node:22-alpine
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci
COPY tsconfig.json eslint.config.mjs ./
COPY src ./src
COPY data ./data
COPY scenarios ./scenarios
RUN npm run build
ENV NODE_ENV=production
ENV PORT=4010
EXPOSE 4010
CMD ["npm", "run", "normal-shift"]
