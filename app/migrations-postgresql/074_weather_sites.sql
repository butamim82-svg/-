ALTER TABLE farm_weather_readings DROP CONSTRAINT farm_weather_readings_pkey;
ALTER TABLE farm_weather_readings ADD PRIMARY KEY(farm_id,site_id);

ALTER TABLE farm_weather_readings ADD COLUMN latitude DOUBLE PRECISION;
ALTER TABLE farm_weather_readings ADD COLUMN longitude DOUBLE PRECISION;
