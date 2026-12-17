INSERT INTO "flags" ("key", "description", "default_on") VALUES ('charts.year_lines', 'Year view line chart (spec 009)', false) ON CONFLICT ("key") DO NOTHING;
