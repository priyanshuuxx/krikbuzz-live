FROM node:20-alpine AS build
WORKDIR /app
COPY package*.json ./
RUN npm ci --ignore-scripts
COPY apps ./apps
COPY tests ./tests
COPY README.md ARCHITECTURE.md .env.example ./
RUN npm run build

FROM node:20-alpine
WORKDIR /app
ENV NODE_ENV=production
COPY package*.json ./
RUN npm ci --omit=dev --ignore-scripts
COPY --from=build /app/apps ./apps
EXPOSE 3000
CMD ["node", "apps/api/src/server.js"]
