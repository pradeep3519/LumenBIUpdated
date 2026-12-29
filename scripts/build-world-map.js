#!/usr/bin/env node
/* ===========================================================================
   scripts/build-world-map.js — builds public/data/world-countries.json, the
   boundaries the Report Map visual draws.

   Sources, both authoritative rather than hand-typed (report-canvas.js kept
   Map out until there was real boundary data):
   - Shapes: Natural Earth 1:110m admin-0 countries (public domain), as
     packaged by world-atlas (ISC, Mike Bostock).
   - Names and codes: i18n-iso-countries (MIT), ISO 3166-1 alpha-2,
     alpha-3 and numeric, plus every English name it knows for each
     country ("United States of America", "United States", ...).

   The shapes are projected here, once, with the Natural Earth projection
   (the same polynomial as d3-geo's geoNaturalEarth1Raw), onto a 1000px
   wide view, and stored as SVG path data rounded to 0.1px. The browser
   then needs no geographic library and no network: the file is served by
   this app like any other asset. Antarctica is left out; it takes a fifth
   of the height and no report is about it.

   Run:  npm run build:map     (only needed if the sources are upgraded)
   =========================================================================== */

const fs = require('fs');
const path = require('path');
const topojson = require('topojson-client');
const countries = require('i18n-iso-countries');
countries.registerLocale(require('i18n-iso-countries/langs/en.json'));

const topo = require('world-atlas/countries-110m.json');
const geo = topojson.feature(topo, topo.objects.countries);

const WIDTH = 1000;
// Natural Earth I, from d3-geo (BSD-3); lambda and phi in radians.
function naturalEarth(lambda, phi) {
  const phi2 = phi * phi, phi4 = phi2 * phi2;
  return [
    lambda * (0.8707 - 0.131979 * phi2 + phi4 * (-0.013791 + phi4 * (0.003971 * phi2 - 0.001529 * phi4))),
    phi * (1.007226 + phi2 * (0.015085 + phi4 * (-0.044475 + 0.028874 * phi2 - 0.005916 * phi4))),
  ];
}
const RAD = Math.PI / 180;
// Extent of the projected world, Antarctica excluded (south to -60).
const [xMax] = naturalEarth(Math.PI, 0);
const [, yTop] = naturalEarth(0, 84 * RAD);
const [, yBottom] = naturalEarth(0, -60 * RAD);
const scale = WIDTH / (2 * xMax);
const HEIGHT = Math.ceil((yTop - yBottom) * scale);
const project = ([lon, lat]) => {
  const [x, y] = naturalEarth(lon * RAD, lat * RAD);
  return [Math.round((x + xMax) * scale * 10) / 10, Math.round((yTop - y) * scale * 10) / 10];
};

let jumps = 0;
function ringPath(ring) {
  // A few rings (the far east of Russia, Fiji) cross the 180th meridian;
  // drawn as they are, they streak across the whole map. Keep such a ring
  // on its own side: points on the far side move by 360 degrees, so the
  // overhang projects just past the map's edge, where the view clips it.
  if (ring.some((p, i) => i && Math.abs(p[0] - ring[i - 1][0]) > 180)) {
    jumps++;
    const east = ring.filter(p => p[0] > 0).length >= ring.length / 2;
    ring = ring.map(([lon, lat]) => [east ? (lon < 0 ? lon + 360 : lon) : (lon > 0 ? lon - 360 : lon), lat]);
  }
  const pts = ring.map(project);
  let d = 'M' + pts[0].join(',');
  for (let i = 1; i < pts.length; i++) {
    if (pts[i][0] === pts[i - 1][0] && pts[i][1] === pts[i - 1][1]) continue;
    d += 'L' + pts[i].join(',');
  }
  return d + 'Z';
}
function geomPath(g) {
  const polys = g.type === 'Polygon' ? [g.coordinates] : g.type === 'MultiPolygon' ? g.coordinates : [];
  return polys.map(p => p.map(ringPath).join('')).join('');
}

const out = [];
const unnamed = [];
geo.features.forEach(f => {
  const name = f.properties && f.properties.name;
  if (name === 'Antarctica') return;
  const numeric = f.id != null ? String(f.id).padStart(3, '0') : null;
  const a2 = numeric ? countries.numericToAlpha2(numeric) : null;
  const a3 = a2 ? countries.alpha2ToAlpha3(a2) : null;
  const names = new Set([name]);
  if (a2) [].concat(countries.getName(a2, 'en', { select: 'all' }) || []).forEach(n => names.add(n));
  if (!a2) unnamed.push(name);
  out.push({ id: numeric, a2: a2 || null, a3: a3 || null, name, names: [...names], d: geomPath(f.geometry) });
});
out.sort((a, b) => a.name.localeCompare(b.name));

const file = {
  source: 'Natural Earth 1:110m admin-0 countries (public domain) via world-atlas 2.0.2 (ISC); ISO codes and names from i18n-iso-countries 7.14.0 (MIT)',
  projection: 'Natural Earth I',
  width: WIDTH, height: HEIGHT,
  countries: out,
};
const dest = path.join(__dirname, '..', 'public', 'data', 'world-countries.json');
fs.mkdirSync(path.dirname(dest), { recursive: true });
fs.writeFileSync(dest, JSON.stringify(file));
console.log(`${out.length} countries, ${WIDTH}x${HEIGHT}, ${(fs.statSync(dest).size / 1024).toFixed(0)} KB -> ${path.relative(process.cwd(), dest)}`);
if (unnamed.length) console.log('no ISO code (matched by name only):', unnamed.join(', '));
if (jumps) console.log('rings kept to one side of the antimeridian:', jumps);
