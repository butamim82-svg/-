import {platformValue} from './platform-control.mjs';
import {settingDefaults} from '../public/platform-control-model.js';
import { operationMember } from './farm-operations.mjs';
import { validAnimalUse } from './opening-herd.mjs';

const hour = 3_600_000;
const ago = (now, hours) => new Date(now - hours * hour).toISOString();
const speciesCodes = ['sheep', 'goat', 'cattle', 'camel'];
const range = (value, min, max) => Number.isFinite(value) && value >= min && value <= max ? value : null;

function openMeteoCondition(code, isDay) {
  switch (code) {
    case 0: return isDay === 0 ? 'سماء صافية' : 'مشمس';
    case 1: return isDay === 0 ? 'صافٍ غالباً' : 'مشمس غالباً';
    case 2: return 'غائم جزئياً';
    case 3: return 'غائم كلياً';
    case 45:
    case 48: return 'ضباب';
    case 51: return 'رذاذ خفيف';
    case 53: return 'رذاذ متوسط';
    case 55: return 'رذاذ كثيف';
    case 56:
    case 57: return 'رذاذ متجمد';
    case 61: return 'أمطار خفيفة';
    case 63: return 'أمطار متوسطة';
    case 65: return 'أمطار غزيرة';
    case 66:
    case 67: return 'أمطار متجمدة';
    case 71:
    case 73:
    case 75:
    case 77: return 'ثلوج';
    case 80:
    case 81: return 'زخات مطر';
    case 82: return 'زخات مطر غزيرة';
    case 85:
    case 86: return 'زخات ثلجية';
    case 95: return 'عاصفة رعدية';
    case 96:
    case 99: return 'عاصفة رعدية مع برد';
    default: return isDay === 0 ? 'سماء صافية' : 'صحو';
  }
}

async function fetchLiveWeather(latitude, longitude, key, fetchWeather, time) {
  if (key) {
    try {
      const url = new URL('https://api.weatherapi.com/v1/current.json');
      url.search = new URLSearchParams({ key, q: `${latitude},${longitude}`, lang: 'ar' });
      const response = await fetchWeather(url, { signal: AbortSignal.timeout(5000), redirect: 'error' });
      if (response.ok) {
        const { current } = await response.json();
        const temperature = current?.temp_c, humidity = current?.humidity, epoch = current?.last_updated_epoch;
        if (Number.isFinite(temperature) && temperature >= -80 && temperature <= 80 && Number.isInteger(epoch) &&
          epoch * 1000 <= time + 20 * 60_000 && epoch * 1000 >= time - 12 * hour) {
          return {
            temperature,
            humidity: range(humidity, 0, 100),
            observedAt: new Date(epoch * 1000).toISOString(),
            condition: typeof current.condition?.text === 'string' ? current.condition.text.trim().slice(0, 100) : null,
            isDay: [0, 1].includes(current.is_day) ? current.is_day : null,
            windKph: range(current.wind_kph, 0, 500),
            precipitationMm: range(current.precip_mm, 0, 1000),
          };
        }
      }
    } catch { /* Fall back to Open-Meteo below. */ }
  }

  const url = new URL('https://api.open-meteo.com/v1/forecast');
  url.search = new URLSearchParams({
    latitude: String(latitude),
    longitude: String(longitude),
    current: 'temperature_2m,relative_humidity_2m,is_day,precipitation,weather_code,wind_speed_10m',
    wind_speed_unit: 'kmh',
    precipitation_unit: 'mm',
    timeformat: 'unixtime',
  });
  const response = await fetchWeather(url, { signal: AbortSignal.timeout(5000), redirect: 'error' });
  if (!response.ok) return null;
  const payload = await response.json();
  const current = payload?.current;
  const temperature = Number(current?.temperature_2m);
  const epoch = Number(current?.time);
  if (!Number.isFinite(temperature) || temperature < -80 || temperature > 80 || !Number.isInteger(epoch) ||
    epoch * 1000 > time + 20 * 60_000 || epoch * 1000 < time - 12 * hour) return null;
  const isDay = [0, 1].includes(Number(current?.is_day)) ? Number(current.is_day) : null;
  const code = Number(current?.weather_code);
  return {
    temperature,
    humidity: range(Number(current?.relative_humidity_2m), 0, 100),
    observedAt: new Date(epoch * 1000).toISOString(),
    condition: Number.isFinite(code) ? openMeteoCondition(code, isDay) : null,
    isDay,
    windKph: range(Number(current?.wind_speed_10m), 0, 500),
    precipitationMm: range(Number(current?.precipitation), 0, 1000),
  };
}

export async function refreshFarmWeather(db, key, fetchWeather = fetch, time = Date.now()) {return db.withConnection(async () => {
    await db.prepare('DELETE FROM farm_weather_readings WHERE fetched_at<=?').run(ago(time, 168));
    const result={configured:true,attempted:0,succeeded:0,failed:0};
    const stamp = new Date(time).toISOString();
    const candidates = await db.prepare(`SELECT s.farm_id AS farmId,s.id AS siteId,s.latitude,s.longitude FROM sites s
    JOIN farms f ON f.id=s.farm_id WHERE f.operational_data_deleted_at IS NULL
    AND NOT EXISTS (SELECT 1 FROM farm_weather_attempts a WHERE a.farm_id=s.farm_id AND a.attempted_at>?)`).all(ago(time, 12));
    const claim = db.prepare(`INSERT INTO farm_weather_attempts VALUES(?,?) ON CONFLICT(farm_id)
    DO UPDATE SET attempted_at=excluded.attempted_at WHERE farm_weather_attempts.attempted_at<=?`);
    const store = db.prepare(`INSERT INTO farm_weather_readings(farm_id,site_id,temperature_c,humidity,observed_at,fetched_at,condition_text,is_day,wind_kph,precipitation_mm,latitude,longitude) VALUES(?,?,?,?,?,?,?,?,?,?,?,?) ON CONFLICT(farm_id,site_id) DO UPDATE SET
    latitude=excluded.latitude,longitude=excluded.longitude,site_id=excluded.site_id,temperature_c=excluded.temperature_c,humidity=excluded.humidity,
    observed_at=excluded.observed_at,fetched_at=excluded.fetched_at,condition_text=excluded.condition_text,
    is_day=excluded.is_day,wind_kph=excluded.wind_kph,precipitation_mm=excluded.precipitation_mm WHERE farm_weather_readings.fetched_at<=excluded.fetched_at`);
    const byFarm=Map.groupBy(candidates,s=>s.farmId);
    for(const [farmId,sites] of byFarm){
      if(!(await claim.run(farmId,stamp,ago(time,12))).changes)continue;
      // One farm refresh cycle every 12 hours (twice daily), one call per distinct coordinate;
      // never reuse a reading from a different location. New sites join the next cycle.
      for(const sameLocation of Map.groupBy(sites,s=>`${s.latitude},${s.longitude}`).values()){
      const site=sameLocation[0];
      if(![site.latitude,site.longitude].every(Number.isFinite))continue;
      result.attempted++;let succeeded=false;
      try {
        const live = await fetchLiveWeather(site.latitude, site.longitude, key, fetchWeather, time);
        if (!live) { result.failed++; continue; }
        for(const target of sameLocation)await store.run(site.farmId, target.siteId, live.temperature, live.humidity, live.observedAt, stamp,
        live.condition, live.isDay, live.windKph, live.precipitationMm,site.latitude,site.longitude);
        result.succeeded++;succeeded=true;
      } catch {result.failed++;/* Preserve the previous reading until the next scheduled attempt. */}
      finally{await db.prepare(`INSERT INTO platform_service_usage(service,day,succeeded,failed) VALUES('weather',?,?,?) ON CONFLICT(service,day) DO UPDATE SET succeeded=platform_service_usage.succeeded+excluded.succeeded,failed=platform_service_usage.failed+excluded.failed`).run(stamp.slice(0,10),Number(succeeded),Number(!succeeded));}
    }
    }
    return result;
  });}

export async function farmHeatReading(db, member, farmId, now = Date.now()) {return db.withConnection(async () => {
    const readings = await db.prepare(`SELECT w.site_id AS siteId,s.name AS siteName,w.temperature_c AS temperature,w.humidity,
    w.observed_at AS observedAt,w.condition_text AS condition,w.is_day AS isDay,w.wind_kph AS windKph,w.precipitation_mm AS precipitationMm
    FROM farm_weather_readings w JOIN sites s ON s.id=w.site_id AND s.farm_id=w.farm_id
    JOIN member_sites ms ON ms.site_id=w.site_id AND ms.farm_id=w.farm_id
    WHERE w.latitude=s.latitude AND w.longitude=s.longitude AND w.farm_id=? AND ms.membership_id=? AND w.fetched_at>? ORDER BY s.created_at,s.record_order`).all(farmId, member.id, ago(now, 168));
    const alerts=[];
    const platform=await platformValue(db,'weather_limits',settingDefaults('weather_limits'));
    const limits = new Map((await db.prepare('SELECT species,use_code AS useCode,thi FROM farm_heat_limits WHERE farm_id=?').all(farmId)).map(r=>[`${r.species}:${r.useCode}`,r.thi]));
    for(const reading of readings){
    const { temperature, humidity } = reading;
    // Thom variant with dry bulb °C and relative humidity as a fraction.
    const thi = humidity === null ? null : 0.8 * temperature + humidity / 100 * (temperature - 14.3) + 46.4;
    const recent = reading.observedAt >= ago(now, 12);
    const pens = recent ? await db.prepare(`SELECT p.id,p.name,p.species,p.use_code AS useCode,
    EXISTS(SELECT 1 FROM pen_equipment pe WHERE pe.pen_id=p.id AND pe.equipment_code='mist_fans') AS mist
    FROM pens p WHERE p.site_id=? AND p.farm_id=? AND p.status='active'`).all(reading.siteId, farmId) : [];
    alerts.push(...pens.flatMap((pen) => {
      const limit = limits.get(`${pen.species}:${pen.useCode}`) ?? limits.get(`${pen.species}:all`) ?? (
      ['sheep', 'goat'].includes(pen.species) ? platform[pen.species+'Thi'] : null);
      const heatIndex = thi !== null && limit !== null && thi >= limit;
      const heat = temperature > platform.hot,cold = temperature < platform.cold;
      return heatIndex || heat || cold ? [{ penId: pen.id, name: pen.name, siteId:reading.siteId, heatIndex, heat, cold, mist: Boolean(pen.mist && heat), limit }] : [];
    }));
    Object.assign(reading,{thi,recent});
    }
    const sites=(await db.prepare('SELECT COUNT(*) AS n FROM member_sites WHERE farm_id=? AND membership_id=?').get(farmId,member.id)).n;
    return {reading:readings[0]??null,readings,coverage:{sites,available:readings.length,recent:readings.filter(r=>r.recent).length},alerts};
  });}

export async function saveFarmHeatLimit(db, userId, { farmId, species, use, thi }) {return db.withConnection(async () => {
    if (!(await operationMember(db, userId, farmId, ['owner']))) return { error: 'not_found' };
    if (!speciesCodes.includes(species) || use !== 'all' && !['female', 'male'].some((sex) => validAnimalUse(use, sex)) ||
    !Number.isFinite(thi) || thi < 30 || thi > 150) return { error: 'invalid_stock_operation' };
    await db.prepare(`INSERT INTO farm_heat_limits VALUES(?,?,?,?) ON CONFLICT(farm_id,species,use_code)
    DO UPDATE SET thi=excluded.thi`).run(farmId, species, use, thi);
    return { ok: true };
  });}
