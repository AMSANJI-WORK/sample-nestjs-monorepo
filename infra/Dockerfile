FROM node:24-bookworm-slim
WORKDIR /workspace
RUN npm install -g pnpm@10.26.2
COPY . .
ENV HUSKY=0 TURBO_TELEMETRY_DISABLED=1
RUN pnpm install --frozen-lockfile && pnpm build
USER node
CMD ["node", "apps/api/dist/main.js"]
