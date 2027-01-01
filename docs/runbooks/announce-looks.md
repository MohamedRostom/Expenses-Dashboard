# Selectable looks: the `appearance.looks` flag

Designs, the six newest backgrounds, corners and spacing are on for everyone in every environment: migration 0032 switches the flag on when a release starts (Rostom, 2027-01-01; ADR-0015).

## Before the release

1. Look at the designs on a phone and a laptop, on the pull request's preview or on staging.
2. Check there that a design can be picked and survives a reload.

The six new backgrounds sit with the other backgrounds, so they also need `appearance.motion`, which is on by default. The landing site has no designs and needs no rebuild.

## Switch it off

Point `DATABASE_URL` at the environment's database and run `pnpm flags set appearance.looks --global off`. Within a minute (ADR-0010), without a deploy, everyone sees Glassy with its own corners and comfortable spacing, and a new background shows as none. Saved choices are kept and come back with `--global on`. A later release doesn't switch it on again, because a migration runs once.
