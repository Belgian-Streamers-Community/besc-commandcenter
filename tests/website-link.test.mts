import assert from 'node:assert/strict';
import test from 'node:test';
import {registeredSiteHost,websiteLink,websiteOrigin} from '../src/lib/website-link.ts';

const www='https://www.example.invalid',old=`https://${registeredSiteHost}`;

test('zonder instelling blijft de geregistreerde host het adres',()=>{
 for(const leeg of [undefined,''])assert.equal(websiteOrigin(registeredSiteHost,leeg),old);
 assert.equal(websiteLink(`${old}/nieuws/a`,''),`${old}/nieuws/a`);
});
test('met instelling krijgen nieuwe en bestaande artikellinks het bezoekersadres',()=>{
 assert.equal(websiteOrigin(registeredSiteHost,www),www);
 assert.equal(websiteLink(`${old}/nieuws/a?b=1#c`,www),`${www}/nieuws/a?b=1#c`);
});
test('andere links en lege waarden blijven ongewijzigd',()=>{
 for(const link of ['https://belgianstreamers.blogspot.com/x','https://website-dev.example.invalid/nieuws/a',`${old}.example.invalid/x`,`http://${registeredSiteHost}/x`,'geen link'])assert.equal(websiteLink(link,www),link);
 assert.equal(websiteLink(null,www),null);assert.equal(websiteLink('',www),null);
});
test('een ongeldig adres wordt genegeerd',()=>{
 for(const fout of ['http://www.example.invalid','https://www.example.invalid/pad','https://a:b@www.example.invalid','https://www.example.invalid:8443','https://www.example.invalid/?x=1','www.example.invalid'])assert.equal(websiteOrigin(registeredSiteHost,fout),old);
});
