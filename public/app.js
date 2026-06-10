// ================= 1. 抓取 HTML 元素 =================
const homeView = document.getElementById('home-view');
const coachView = document.getElementById('coach-view');
const riderView = document.getElementById('rider-view');
const btnGoCoach = document.getElementById('btn-go-coach');
const btnGoRider = document.getElementById('btn-go-rider');
const btnBackElements = document.querySelectorAll('.btn-back');
const displayNickname = document.getElementById('display-nickname');
const coachDashboard = document.getElementById('coach-dashboard');

// 學員專屬元素
const btnConnectPower = document.getElementById('btn-connect-power');
const btnConnectCadence = document.getElementById('btn-connect-cadence');
const btnConnectHr = document.getElementById('btn-connect-hr');
const myPowerEl = document.getElementById('my-power');
const myRpmEl = document.getElementById('my-rpm');
const myHrEl = document.getElementById('my-hr');
const socket = io();
const riderTimeouts = {};

// 記錄學員目前的狀態
let myNickname = "";
let currentPower = 0;
let currentRpm = 0;
let currentHr = 0;
let syncInterval = null; // 用來存定時發送的計時器
let wakeLock = null;     // 螢幕喚醒鎖定

// ================= 2. 畫面切換與基礎邏輯 =================
function switchView(targetView) {
    homeView.classList.add('hidden');
    coachView.classList.add('hidden');
    riderView.classList.add('hidden');
    targetView.classList.remove('hidden');
}

btnGoCoach.addEventListener('click', () => {
    if (prompt('請輸入教練專屬密碼：') === '8888') {
        switchView(coachView);
        socket.emit('join-coach-room');
    }
});

btnGoRider.addEventListener('click', async () => {
    const nickname = prompt('請輸入您在飛輪課的暱稱：');
    if (nickname && nickname.trim() !== "") {
        myNickname = nickname;
        displayNickname.textContent = nickname;
        switchView(riderView);
        
        // 進入騎乘畫面時，啟動螢幕防休眠
        requestWakeLock();
        // 啟動每秒同步機制
        startDataSync();
    }
});

btnBackElements.forEach(btn => {
    btn.addEventListener('click', () => {
        switchView(homeView);
        if (syncInterval) clearInterval(syncInterval);
        if (wakeLock) wakeLock.release(); // 釋放螢幕鎖定
    });
});

// ================= 3. 教練端邏輯 (維持不變) =================
socket.on('update-riders-data', (riders) => {
    riders.forEach(rider => {
        let card = document.getElementById(`rider-${rider.name}`);
        if (!card) {
            card = document.createElement('div');
            card.id = `rider-${rider.name}`;
            card.className = 'rider-card card';
            coachDashboard.appendChild(card);
        }
        card.classList.remove('offline');
        card.innerHTML = `
            <div class="rider-name">${rider.name}</div>
            <div class="data-row">⚡ 功率: <span>${rider.power}</span> W</div>
            <div class="data-row">🔄 踏頻: <span>${rider.rpm}</span> RPM</div>
            <div class="data-row">❤️ 心跳: <span>${rider.hr}</span> BPM</div>
        `;
        if (riderTimeouts[rider.name]) clearTimeout(riderTimeouts[rider.name]);
        riderTimeouts[rider.name] = setTimeout(() => {
            const expiredCard = document.getElementById(`rider-${rider.name}`);
            if (expiredCard) expiredCard.classList.add('offline');
        }, 3000);
    });
});

// ================= 4. 學員端 Web Bluetooth 與硬體連線 =================

// 防止螢幕休眠 API
async function requestWakeLock() {
    try {
        if ('wakeLock' in navigator) {
            wakeLock = await navigator.wakeLock.request('screen');
            console.log('☀️ 螢幕防休眠已啟動');
        }
    } catch (err) {
        console.error('無法鎖定螢幕:', err);
    }
}

// 每秒鐘將最新資料打成 JSON 送給 Server (節流機制)
function startDataSync() {
    syncInterval = setInterval(() => {
        const payload = {
            name: myNickname,
            power: currentPower,
            rpm: currentRpm,
            hr: currentHr
        };
        socket.emit('send-rider-data', payload);
    }, 1000); // 1000 毫秒 = 1 秒
}

// 用來處理踏頻歸零的計時器
let cadenceZeroTimeout = null;

// A. 連接功率計 (0x1818 Cycling Power)
btnConnectPower.addEventListener('click', async () => {
    try {
        const device = await navigator.bluetooth.requestDevice({
            filters: [{ services: ['cycling_power'] }]
        });
        const server = await device.gatt.connect();
        const service = await server.getPrimaryService('cycling_power');
        const characteristic = await service.getCharacteristic('cycling_power_measurement');
        
        await characteristic.startNotifications();
        btnConnectPower.textContent = "✅ 功率計已連接";
        btnConnectPower.style.backgroundColor = "#059669"; // 變深綠色

        characteristic.addEventListener('characteristicvaluechanged', (event) => {
            const value = event.target.value;
            const power = value.getInt16(2, true); // 解析功率
            currentPower = power;
            myPowerEl.textContent = power;
        });
    } catch (error) {
        console.error("功率計連接失敗:", error);
        alert("連接失敗或取消：" + error.message);
    }
});

// B. 連接踏頻器 (0x1816 Cycling Speed and Cadence)
btnConnectCadence.addEventListener('click', async () => {
    try {
        const device = await navigator.bluetooth.requestDevice({
            filters: [{ services: ['cycling_speed_and_cadence'] }]
        });
        const server = await device.gatt.connect();
        const service = await server.getPrimaryService('cycling_speed_and_cadence');
        const characteristic = await service.getCharacteristic('csc_measurement');
        
        await characteristic.startNotifications();
        btnConnectCadence.textContent = "✅ 踏頻器已連接";
        btnConnectCadence.style.backgroundColor = "#059669";
        
        let lastCrankRevs = -1;
        let lastCrankTime = -1;

characteristic.addEventListener('characteristicvaluechanged', (event) => {
            const value = event.target.value;
            const flags = value.getUint8(0);
            const hasWheelData = flags & 0x01;
            const hasCrankData = flags & 0x02;

            if (hasCrankData) {
                let offset = 1;
                if (hasWheelData) offset += 6; 

                const crankRevs = value.getUint16(offset, true);
                const crankTime = value.getUint16(offset + 2, true);

                if (lastCrankTime !== -1) {
                    let timeDiff = crankTime - lastCrankTime;
                    let revsDiff = crankRevs - lastCrankRevs;

                    if (timeDiff < 0) timeDiff += 65536;
                    if (revsDiff < 0) revsDiff += 65536;

                    // 確保感測器的時間有往前推進
                    if (timeDiff > 0) {
                        
                        // ✨ 核心修正：圈數真的有增加 (代表有在踩)，才計算 RPM 與重置計時器
                        if (revsDiff > 0) {
                            const timeInSeconds = timeDiff / 1024.0;
                            currentRpm = Math.round((revsDiff / timeInSeconds) * 60);
                            myRpmEl.textContent = currentRpm;

                            // 既然有在踩，就清除舊的歸零計時器，重新倒數 3 秒
                            if (cadenceZeroTimeout) clearTimeout(cadenceZeroTimeout);
                            cadenceZeroTimeout = setTimeout(() => {
                                currentRpm = 0;
                                myRpmEl.textContent = 0;
                            }, 3000);
                        }
                        
                        // 更新最後記錄，供下一次比對
                        lastCrankRevs = crankRevs;
                        lastCrankTime = crankTime;
                    }
                } else {
                    // 第一次收到資料，只做記錄
                    lastCrankRevs = crankRevs;
                    lastCrankTime = crankTime;
                }
            }
        });
    } catch (error) {
        console.error("踏頻器連接失敗:", error);
        alert("連接失敗或找不到設備：" + error.message);
    }
});

// C. 連接心跳帶 (0x180D Heart Rate)
btnConnectHr.addEventListener('click', async () => {
    try {
        const device = await navigator.bluetooth.requestDevice({
            filters: [{ services: ['heart_rate'] }]
        });
        const server = await device.gatt.connect();
        const service = await server.getPrimaryService('heart_rate');
        const characteristic = await service.getCharacteristic('heart_rate_measurement');
        
        await characteristic.startNotifications();
        btnConnectHr.textContent = "✅ 心跳帶已連接";
        btnConnectHr.style.backgroundColor = "#b91c1c"; // 變深紅色

        characteristic.addEventListener('characteristicvaluechanged', (event) => {
            const value = event.target.value;
            const hr = value.getUint8(1); 
            currentHr = hr;
            myHrEl.textContent = hr;
        });
    } catch (error) {
        console.error("心跳帶連接失敗:", error);
        alert("連接失敗或取消：" + error.message);
    }
});