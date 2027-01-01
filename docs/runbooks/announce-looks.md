# Selectable looks: turning `appearance.looks` on

Designs, the six newest backgrounds, corners and spacing are off for everyone until Rostom has looked at them on a phone and a laptop (ADR-0015). To try them on one account first, run `pnpm flags set appearance.looks --user <email> on`.

## Turn it on

1. Point `DATABASE_URL` at the environment's database and run `pnpm flags set appearance.looks --global on`. The picker appears in Settings › Appearance within a minute (ADR-0010), without a deploy.
2. Check there that a design can be picked and survives a reload.

The six new backgrounds sit with the other backgrounds, so they also need `appearance.motion`, which is on by default. The landing site has no designs and needs no rebuild.

## Switch it off

Run `pnpm flags set appearance.looks --global off` against the same database. Everyone sees Glassy with its own corners and comfortable spacing, and a new background shows as none. Saved choices are kept and come back when it is on again.
