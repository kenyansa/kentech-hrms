# 17. Docker Compose, with one image for the API and the worker

Date: 24 December 2026. Status: accepted.

## Context

The system is now four programs: database, API, worker and web server. They should start the same way on a new developer's computer and on a small server. Where it will be hosted is not decided.

## Decision

- **Two images.** `hrms-api` runs the API, the worker and the migrations, so they can never be different versions. `hrms-web` is Caddy with the built app.
- **One `compose.yaml` for both uses.** What differs is in `.env.docker`, which `npm run docker:setup` writes with random passwords. With a domain name it writes the settings for a server.
- **Caddy is the only way in.** It serves the app, passes `/api` on, and gets its own certificate. The app and API share one address, so cookies stay strict and no other site is allowed in.
- **Migrations run first**, in their own container with the owner's password. The API and worker only have the restricted one, so they cannot get round company isolation.
- **Little to attack.** The API and worker do not run as root, cannot write to their own code, and have no extra system rights. The database has no open port.
- **Emails on your own computer** go to Mailpit, which shows them and sends nothing.

## Consequences

- Three volumes matter. `db` and `files` must be backed up together, and `ENCRYPTION_KEY` apart from them.
- An update stops the API for a few seconds, and Caddy holds requests meanwhile. Migrations must therefore work with the version before them.
- One server means no spare. That is enough for a start, and the images also run on a larger platform.
- TypeScript runs through `tsx` in the image, as in development. There is no second build to go wrong, and a start takes a few seconds longer.

## Turned down

- **Everything in one container.** One part failing would hide in the others, and each could reach every secret.
- **Kubernetes.** Far more to learn and run than one server needs.
- **Nginx with certbot.** Certificates would be one more thing to set up and renew.
