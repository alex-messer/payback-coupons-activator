FROM node:24-bookworm-slim

# xvfb-run needs xauth, which --no-install-recommends would skip.
RUN apt-get update \
  && apt-get install -y --no-install-recommends xvfb xauth \
  && rm -rf /var/lib/apt/lists/*

WORKDIR /app
COPY package.json package-lock.json ./
# As root: patchright installs Google Chrome and its libs via apt. --ignore-scripts skips husky (no .git here).
# The base image's non-root "node" user owns /app (test-results/, playwright-report/) and the state dir;
# a new named volume mounted on the state dir copies that owner.
RUN npm ci --ignore-scripts \
  && npx patchright install --with-deps chrome \
  && rm -rf /var/lib/apt/lists/* /root/.npm \
  && mkdir /home/node/.payback-coupons-activator \
  && chown node:node /app /home/node/.payback-coupons-activator
COPY . .
USER node

# Same time zone and language as a German desktop: a UTC/en-US browser on a German IP looks like a bot.
ENV TZ=Europe/Berlin LANG=de_DE.UTF-8

# Headful Chrome (best stealth) on a fixed virtual screen. With HEADLESS=1 Chrome runs headless and Xvfb idles.
ENTRYPOINT ["xvfb-run", "-a", "--server-args=-screen 0 1920x1080x24"]
# The launcher itself, not the npm script: its --env-file flags need files that the image does not contain.
CMD ["node", "scripts/run-activation.mjs"]
