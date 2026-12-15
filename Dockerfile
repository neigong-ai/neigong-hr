FROM node:22-bookworm-slim

RUN apt-get update && apt-get install -y --no-install-recommends \
    git \
    poppler-utils \
    libreoffice-writer-nogui \
    libreoffice-impress-nogui \
    fonts-noto-cjk \
    ca-certificates \
  && rm -rf /var/lib/apt/lists/*

# Fetch public Apache-2.0 NeiGong-Data core engine as sibling package
WORKDIR /opt
RUN git clone --depth 1 https://github.com/neigong-ai/neigong-data.git /opt/neigong-data \
  && cd /opt/neigong-data && npm install --omit=dev --no-audit --no-fund

WORKDIR /opt/neigong-hr
COPY package.json ./
RUN npm install --omit=dev --no-audit --no-fund

COPY . .
WORKDIR /opt/neigong-hr/webui
RUN npm install --no-audit --no-fund && npx vite build

WORKDIR /opt/neigong-hr
ENV NEIGONG_HR_HOST=0.0.0.0
ENV NEIGONG_HR_PORT=8095
EXPOSE 8095

CMD ["sh", "-c", "node scripts/seed-hr-demo.js && node src/server/cli.js"]
