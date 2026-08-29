// Простой персональный сервер напоминаний для приложения "Мой прогресс"
// Хранит: push-подписку телефона + настройки напоминаний, раз в минуту проверяет и шлёт уведомления.

const express = require('express');
const cors = require('cors');
const webpush = require('web-push');
const cron = require('node-cron');
const fs = require('fs');
const path = require('path');

const app = express();
app.use(cors()); // разрешаем приложению (другой сайт) обращаться к этому серверу
app.use(express.json());

// Часовой пояс, по которому считаются "9:00" и время произвольных напоминаний.
const TIMEZONE = 'Europe/Bucharest';

// ==== VAPID-ключи (публичный такой же должен быть вставлен в приложение на телефоне) ====
const VAPID_PUBLIC = process.env.VAPID_PUBLIC || 'BNK_jC02ggcgcZ8eo85Y4AqbRBLkH5xdcinQO-zkzrXCEbybMvBh-dnXY0GVVLEI5htpNdof3DohMWFWi57TEg0';
const VAPID_PRIVATE = process.env.VAPID_PRIVATE || 'TqUsh2cCeRBt0QQ0eRGDoCKDFpgYQIcyah_1kXWa_zs';
webpush.setVapidDetails('mailto:example@example.com', VAPID_PUBLIC, VAPID_PRIVATE);

// ==== Хранилище (простой JSON-файл, т.к. приложение личное, для одного человека) ====
const DATA_FILE = path.join(__dirname, 'data.json');
function loadData() {
  try { return JSON.parse(fs.readFileSync(DATA_FILE, 'utf8')); }
  catch (e) {
    return {
      subscription: null, waterHours: 2, lastWaterLog: null,
      weightDays: 7, measureDays: 28, lastWeightLog: null, lastMeasureLog: null,
      lastSentWater: null, lastSentWeight: null, lastSentMeasure: null,
      customReminders: [], customLastSent: {}
    };
  }
}
function saveData(d) { fs.writeFileSync(DATA_FILE, JSON.stringify(d, null, 2)); }

let data = loadData();
if (!data.customReminders) data.customReminders = [];
if (!data.customLastSent) data.customLastSent = {};

// ==== Время в нужном часовом поясе ====
function localParts(date) {
  const hm = new Intl.DateTimeFormat('en-GB', { timeZone: TIMEZONE, hour: '2-digit', minute: '2-digit', hour12: false }).format(date);
  const [h, m] = hm.split(':').map(Number);
  const dateStr = new Intl.DateTimeFormat('en-CA', { timeZone: TIMEZONE, year: 'numeric', month: '2-digit', day: '2-digit' }).format(date);
  return { h, m, dateStr };
}

// ==== API для телефона ====

app.post('/api/subscribe', (req, res) => {
  data.subscription = req.body.subscription;
  saveData(data);
  res.json({ ok: true });
});

app.post('/api/settings', (req, res) => {
  const { waterHours, lastWaterLog, weightDays, measureDays, lastWeightLog, lastMeasureLog, customReminders } = req.body;
  if (waterHours != null) data.waterHours = waterHours;
  if (lastWaterLog != null) data.lastWaterLog = lastWaterLog;
  if (weightDays != null) data.weightDays = weightDays;
  if (measureDays != null) data.measureDays = measureDays;
  if (lastWeightLog != null) data.lastWeightLog = lastWeightLog;
  if (lastMeasureLog != null) data.lastMeasureLog = lastMeasureLog;
  if (Array.isArray(customReminders)) data.customReminders = customReminders;
  saveData(data);
  res.json({ ok: true });
});

app.get('/health', (req, res) => res.send('ok'));
app.get('/', (req, res) => res.send('Сервер напоминаний "Мой прогресс" работает.'));

// ==== Отправка уведомления ====
function sendPush(title, body) {
  if (!data.subscription) return;
  const payload = JSON.stringify({ title, body });
  webpush.sendNotification(data.subscription, payload).catch(err => {
    console.error('Push error:', err.message);
    if (err.statusCode === 410 || err.statusCode === 404) {
      data.subscription = null;
      saveData(data);
    }
  });
}

// ==== Проверка раз в минуту ====
cron.schedule('* * * * *', () => {
  const now = new Date();
  const { h, m, dateStr } = localParts(now);
  data = loadData();
  if (!data.customLastSent) data.customLastSent = {};

  // Вода
  if (data.lastWaterLog && data.waterHours) {
    const next = new Date(data.lastWaterLog).getTime() + data.waterHours * 3600000;
    if (now.getTime() >= next && (!data.lastSentWater || new Date(data.lastSentWater).getTime() < next)) {
      sendPush('💧 Пора попить воды', 'Не забудь про воду!');
      data.lastSentWater = now.toISOString();
      saveData(data);
    }
  }

  // Взвешивание — раз в день в 9:00 по местному времени
  if (h === 9 && m === 0 && data.lastWeightLog && data.weightDays) {
    const next = new Date(data.lastWeightLog);
    next.setDate(next.getDate() + data.weightDays);
    const nextDateStr = localParts(next).dateStr;
    if (dateStr === nextDateStr && data.lastSentWeight !== dateStr) {
      sendPush('⚖️ Сегодня взвешивание', 'Не забудь внести вес в приложение.');
      data.lastSentWeight = dateStr;
      saveData(data);
    }
  }

  // Замеры — тоже в 9:00 по местному времени
  if (h === 9 && m === 0 && data.lastMeasureLog && data.measureDays) {
    const next = new Date(data.lastMeasureLog);
    next.setDate(next.getDate() + data.measureDays);
    const nextDateStr = localParts(next).dateStr;
    if (dateStr === nextDateStr && data.lastSentMeasure !== dateStr) {
      sendPush('📏 Сегодня замеры', 'Не забудь внести параметры в приложение.');
      data.lastSentMeasure = dateStr;
      saveData(data);
    }
  }

  // Произвольные напоминания (таблетки и т.п.)
  (data.customReminders || []).forEach(r => {
    if (r.type === 'daily') {
      const [rh, rm] = (r.time || '09:00').split(':').map(Number);
      if (h === rh && m === rm && data.customLastSent[r.id] !== dateStr) {
        sendPush('💊 ' + r.name, 'Напоминание из приложения «Мой прогресс».');
        data.customLastSent[r.id] = dateStr;
        saveData(data);
      }
    } else if (r.type === 'interval' && r.lastLog && r.hours) {
      const next = new Date(r.lastLog).getTime() + r.hours * 3600000;
      const sentKey = 'interval_' + r.id;
      if (now.getTime() >= next && (!data.customLastSent[sentKey] || new Date(data.customLastSent[sentKey]).getTime() < next)) {
        sendPush('💊 ' + r.name, 'Напоминание из приложения «Мой прогресс».');
        data.customLastSent[sentKey] = now.toISOString();
        saveData(data);
      }
    }
  });
});

const PORT = process.env.PORT || 3000;
app.listen(PORT, () => console.log('Сервер напоминаний запущен на порту ' + PORT));
