FROM mcr.microsoft.com/playwright:v1.57.0-noble

WORKDIR /app
COPY package*.json ./
RUN npm install --omit=dev --no-audit --no-fund
COPY . .

ENV NODE_ENV=production
ENV SPECTRAIQ_MCP_TRANSPORT=http
ENV SPECTRAIQ_MCP_HOST=0.0.0.0
ENV PORT=3333

EXPOSE 3333
CMD ["node", "src/mcp-server.mjs", "--http"]
