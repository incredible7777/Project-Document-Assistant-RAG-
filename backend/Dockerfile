FROM node:22-bookworm-slim

RUN apt-get update && apt-get install -y --no-install-recommends \
    poppler-utils \
    tesseract-ocr \
    tesseract-ocr-eng \
    ca-certificates \
  && rm -rf /var/lib/apt/lists/*

WORKDIR /app

COPY backend/package*.json ./
RUN npm install --omit=dev

COPY backend/src ./src
COPY sample_data ./sample_data
COPY db/init.sql ./db/init.sql

RUN mkdir -p /app/storage/pdfs

EXPOSE 4000

CMD ["node", "src/index.js"]
