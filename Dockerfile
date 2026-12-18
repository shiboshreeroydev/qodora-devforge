FROM node:20-alpine
WORKDIR /app
COPY . .
# PORT is injected by the host (Railway/Render); server defaults to 3000 locally.
# DATA_DIR can be overridden to a mounted volume path (e.g. /data on Railway).
ENV DATA_DIR=/app/data
EXPOSE 3000
CMD ["node","server.js"]
