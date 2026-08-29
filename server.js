// Простой персональный сервер напоминаний для приложения "Мой прогресс"
// Хранит: push-подписку телефона + настройки напоминаний, раз в минуту проверяет и шлёт уведомления.

const express = require('express');
const webpush = require('web-push');
const cron = require('node-cron');
const fs = require('fs');
const path = require('path');

const app = express();
app.use(express.json());

// ==== VAPID-ключи (публичный такой же должен быть вставлен в приложение на телефоне) ====
const VAPID_PUBLIC = process.env.VAPID_PUBLIC || 'BNK_jC02ggcgcZ8eo85Y4AqbRBLkH5xdcinQO-zkzrXCEbybMvBh-dnXY0GVVLEI5htpNdof3DohMWFWi57TEg0';
const VAPID_PRIVATE = process.env.VAPID_PRIVATE || 'TqUsh2cCeRBt0QQ0eRGDoCKDFpgYQIcyah_1kXWa_zs';
webpush.setVapidDetails('mailto:example@example.com', VAPID_PUBLIC, VAPID_PRIVATE);

// ==== Хранилище (простой JSON-файл, т.к. приложение личное, для одного человека) ====
const DATA_FILE = path.join(__dirname, 'data.json');
function loadData() {
  try { return JSON.parse(fs.readFileSync(DATA_FILE, 'utf8')); }
  catch (e) { return { subscription: null, waterHours: 2, lastWaterLog: null, weightDays: 7, measureDays: 28, lastWeightLog: null, lastMeasureLog: null, lastSentWater: null, lastSentWeight: null, lastSentMeasure: null }; }
}
function saveData(d) { fs.writeFileSync(DATA_FILE, JSON.stringify(d, null, 2)); }

let data = loadData();

// ==== API для телефона ====

// Сохранить push-подписку (вызывается один раз при включении уведомлений)
app.post('/api/subscribe', (req, res) => {
  data.subscription = req.body.subscription;
  saveData(data);
  res.json({ ok: true });
});

// Обновить настройки напоминаний (вызывается при каждом изменении в приложении)
app.post('/api/settings', (req, res) => {
  const { waterHours, lastWaterLog, weightDays, measureDays, lastWeightLog, lastMeasureLog } = req.body;
  if (waterHours != null) data.waterHours = waterHours;
  if (lastWaterLog != null) data.lastWaterLog = lastWaterLog;
  if (weightDays != null) data.weightDays = weightDays;
  if (measureDays != null) data.measureDays = measureDays;
  if (lastWeightLog != null) data.lastWeightLog = lastWeightLog;
  if (lastMeasureLog != null) data.lastMeasureLog = lastMeasureLog;
  saveData(data);
  res.json({ ok: true });
});

// Для внешнего "пинга", чтобы сервер не засыпал
app.get('/health', (req, res) => res.send('ok'));

app.get('/', (req, res) => res.send('Сервер напоминаний "Мой прогресс" работает.'));

// ==== Отправка уведомления ====
function sendPush(title, body) {
  if (!data.subscription) return;
  const payload = JSON.stringify({ title, body });
  webpush.sendNotification(data.subscription, payload).catch(err => {
    console.error('Push error:', err.message);
    if (err.statusCode === 410 || err.statusCode === 404) {
      // подписка больше не действительна (например, переустановили приложение)
      data.subscription = null;
      saveData(data);
    }
  });
}

// ==== Проверка раз в минуту ====
cron.schedule('* * * * *', () => {
  const now = new Date();
  data = loadData();

  // Вода
  if (data.lastWaterLog && data.waterHours) {
    const next = new Date(data.lastWaterLog).getTime() + data.waterHours * 3600000;
    if (now.getTime() >= next && (!data.lastSentWater || new Date(data.lastSentWater).getTime() < next)) {
      sendPush('💧 Пора попить воды', 'Не забудь про воду!');
      data.lastSentWater = now.toISOString();
      saveData(data);
    }
  }

  // Взвешивание (проверяем раз в день, в 9 утра)
  if (now.getHours() === 9 && now.getMinutes() === 0 && data.lastWeightLog && data.weightDays) {
    const next = new Date(data.lastWeightLog);
    next.setDate(next.getDate() + data.weightDays);
    const today = now.toISOString().slice(0,10);
    if (today === next.toISOString().slice(0,10) && data.lastSentWeight !== today) {
      sendPush('⚖️ Сегодня взвешивание', 'Не забудь внести вес в приложение.');
      data.lastSentWeight = today;
      saveData(data);
    }
  }

  // Замеры (тоже в 9 утра)
  if (now.getHours() === 9 && now.getMinutes() === 0 && data.lastMeasureLog && data.measureDays) {
    const next = new Date(data.lastMeasureLog);
    next.setDate(next.getDate() + data.measureDays);
    const today = now.toISOString().slice(0,10);
    if (today === next.toISOString().slice(0,10) && data.lastSentMeasure !== today) {
      sendPush('📏 Сегодня замеры', 'Не забудь внести параметры в приложение.');
      data.lastSentMeasure = today;
      saveData(data);
    }
  }
});

const PORT = process.env.PORT || 3000;
app.listen(PORT, () => console.log('Сервер напоминаний запущен на порту ' + PORT));
