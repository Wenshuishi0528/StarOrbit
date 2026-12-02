// Rebuild the two small offline point clouds from the upstream files in README.md.
// Usage: node assets/universe/prepare.mjs EDR-Viz-Outreach-VAC.csv.gz 2mrs.xml NearbyGalaxies_Jan2021_PUBLIC.fits
import fs from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { createHash } from 'node:crypto';
import { equatorialPosition } from '../../src/universe-atlas-data.js';

const [desiFile, mrsFile, nearbyFile] = process.argv.slice(2);
const source = fs.readFileSync(desiFile);
if (createHash('sha256').update(source).digest('hex') !== '83a4c4c4c4e8eb309e6a71459b3e6087113b82ef03edeeb09752ce368443b6d6')
  throw Error('Expected DESI EDR EPO Viz v1.0');

function stableHash(text) {
  let hash = 2166136261;
  for (const ch of text) hash = Math.imul(hash ^ ch.charCodeAt(0), 16777619);
  return hash >>> 0;
}
function save(name, data) {
  fs.writeFileSync(new URL(name, import.meta.url), JSON.stringify(data) + '\n');
}
const desi = [];
for (const line of gunzipSync(source).toString().trim().split('\n').slice(1)) {
  const [target, , , , , tracer,x,y,z] = line.split(',');
  if (stableHash(target) % 67 !== 0) continue;
  desi.push([target, Number(tracer),Number(x),Number(y),Number(z)]);
}
const positions = Buffer.alloc(desi.length * 12);
const ids = Buffer.alloc(desi.length * 8);
const tracers = Buffer.alloc(desi.length);
desi.forEach(([id,t,x,y,z],i) => {
  ids.writeBigUInt64LE(BigInt(id),i*8);
  tracers[i]=t;
  [x,y,z].forEach((v,axis) => positions.writeFloatLE(v,i*12+axis*4));
});
save('desi-edr.json', {count:desi.length,xyz:positions.toString('base64'),ids:ids.toString('base64'),tracers:tracers.toString('base64')});

const xml = fs.readFileSync(mrsFile,'utf8');
if (!xml.includes('name="QUERY_STATUS" value="OK"') || /value="OVERFLOW"/.test(xml)) throw Error('Incomplete 2MRS TAP response');
const rows = Buffer.from(xml.match(/<STREAM[^>]*>([\s\S]*?)<\/STREAM>/)[1],'base64');
if (!xml.includes('ucd="meta.id;meta.main" name="name"')) throw Error('Missing HEASARC identifier');
const mrs=[];
for (let offset=0;offset<rows.length;) {
  const ra=rows.readDoubleBE(offset), dec=rows.readDoubleBE(offset+8), velocity=rows.readInt32BE(offset+16);
  const magnitude=rows.readDoubleBE(offset+20);
  const length=rows.readUInt32BE(offset+28), name=rows.toString('ascii',offset+32,offset+32+length).trim();
  if (!/^2MASS J\d{8}[+-]\d{7}$/.test(name)) throw Error('Unexpected 2MASS designation');
  offset+=32+length;
  // Low-z recessional velocity approximation, not a peculiar-velocity correction.
  mrs.push([...equatorialPosition(ra,dec,velocity/70*3.2615637771674337), magnitude,name.slice(7)]);
}
if (mrs.length !== 43134 || new Set(mrs.map(row=>row[4])).size!==mrs.length) throw Error('Incomplete or duplicate 2MRS records');
mrs.sort((a,b)=>a[0]-b[0]||a[1]-b[1]);
const xyz=Buffer.alloc(mrs.length*12);
const magnitudes=Buffer.alloc(mrs.length);
mrs.forEach((row,i)=>{
  row.slice(0,3).forEach((v,axis)=>xyz.writeFloatLE(v,i*12+axis*4));
  magnitudes[i]=Number.isFinite(row[3]) ? Math.max(0,Math.min(254,Math.round(row[3]*16))) : 255;
});
save('2mrs.json',{count:mrs.length,xyz:xyz.toString('base64'),ks:magnitudes.toString('base64'),names:mrs.map(row=>row[4]).join('')});
const fits=fs.readFileSync(nearbyFile);
if (createHash('sha256').update(fits).digest('hex')!=='879c15cb0aee9357287fd32268276eff5b36501a11d0b434a5d58c461240502d')
  throw Error('Expected McConnachie January 2021 FITS');
let end=2880;
while (end<fits.length && fits.toString('ascii',end,end+4)!=='END ') end+=80;
const start=Math.ceil((end+80)/2880)*2880, nearby=[];
function angle(s) {
  const [d,m,sec]=s.split(':').map(Number);
  return (s.startsWith('-')?-1:1)*(Math.abs(d)+m/60+sec/3600);
}
for (let i=start;i<start+268*144;i+=268) {
  const name=fits.toString('ascii',i,i+16).trim();
  if (name.startsWith('*') || ['LMC','SMC','M32','Triangulum','NGC205','NGC6822'].includes(name)) continue;
  const ra=angle(fits.toString('ascii',i+16,i+26).trim())*15;
  const dec=angle(fits.toString('ascii',i+26,i+37).trim());
  const mod=fits.readFloatBE(i+41);
  if (!(mod>10&&mod<30)) continue;
  nearby.push([name,Number(ra.toFixed(5)),Number(dec.toFixed(5)),Math.round(10**((mod+5)/5)*3.261563777)]);
}
save('nearby.json',nearby);
console.log('DESI EDR',desi.length,'2MRS',mrs.length,'nearby galaxies',nearby.length);
