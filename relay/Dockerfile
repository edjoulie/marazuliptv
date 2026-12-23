FROM node:22-alpine
RUN apk add --no-cache ffmpeg
WORKDIR /app
COPY server.mjs private.mjs ./
# Lisible par l'utilisateur node quels que soient les droits du fichier sur la machine hôte
RUN chmod 644 /app/*.mjs
RUN mkdir -p /data && chown node:node /data
USER node
EXPOSE 8080
CMD ["node", "server.mjs"]
