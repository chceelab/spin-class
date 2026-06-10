const express = require('express');
const http = require('http');
const { Server } = require('socket.io');

const app = express();
const server = http.createServer(app);
const io = new Server(server);

app.use(express.static('public'));

// 用一個物件來儲存所有學員目前的最新數據
const ridersData = {};

io.on('connection', (socket) => {
    console.log('🟢 新連線 ID:', socket.id);

    // 教練加入房間
    socket.on('join-coach-room', () => {
        socket.join('coach-room');
        console.log(`👨‍🏫 教練已加入，ID: ${socket.id}`);
    });

    // 接收來自個人端的真實數據
    socket.on('send-rider-data', (data) => {
        // 將該名學員的資料更新到記憶體中 (使用名字作為 key)
        ridersData[data.name] = data;
    });

    socket.on('disconnect', () => {
        console.log('🔴 斷線 ID:', socket.id);
        // 實務上可以在這裡把 ridersData 裡的該名學員標記為斷線，此處先保持簡單
    });
});

// 每秒鐘將記憶體中「所有學員的最新狀態」廣播給教練端
setInterval(() => {
    // Object.values() 會把物件轉換成陣列，符合我們教練端原本的格式
    const dataArray = Object.values(ridersData);
    if (dataArray.length > 0) {
        io.to('coach-room').emit('update-riders-data', dataArray);
    }
}, 1000);

const PORT = 3000;
server.listen(PORT, () => {
    console.log(`🚀 伺服器已啟動：http://localhost:${PORT}`);
});