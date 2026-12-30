# Interface and load balancer. Build context: work/
ARG NODE_IMAGE=node:22-slim
ARG NGINX_IMAGE=nginx:1.27-alpine
FROM ${NODE_IMAGE} AS build
WORKDIR /srv/frontend
COPY frontend/package.json frontend/package-lock.json ./
RUN npm ci --no-audit --no-fund
COPY frontend/ ./
RUN npx vite build
FROM ${NGINX_IMAGE}
COPY infra/docker/nginx.conf /etc/nginx/nginx.conf
COPY --from=build /srv/frontend/dist /usr/share/nginx/html
