const express = require('express');
const http = require('http');
const { Server } = require('socket.io');
const fs = require('fs');
const path = require('path');

const app = express();
const server = http.createServer(app);
const io = new Server(server, {
  maxHttpBufferSize: 15e6
});

const PORT = process.env.PORT || 3000;
const DATA_DIR = fs.existsSync('/data') ? '/data' : path.join(__dirname, 'data');
if (!fs.existsSync(DATA_DIR)) fs.mkdirSync(DATA_DIR, { recursive: true });

const DB_FILE = path.join(DATA_DIR, 'srilaya_db.json');

const ADMINS = new Set([
  'Meridianth',
  'Rhythm_Reaper',
  'IVNAT',
  '1236FJVXD',
  'ComfeeCatUwu'
]);

const USERNAME_REGEX = /^[a-zA-Z0-9_]{1,25}$/;

let db = {
  users: {},
  posts: [],
  stories: [],
  kitchen: [],
  orders: [],
  mantras: []
};

if (fs.existsSync(DB_FILE)) {
  try {
    db = Object.assign(db, JSON.parse(fs.readFileSync(DB_FILE, 'utf8')));
  } catch (e) {
    console.error('Failed to load DB, starting fresh:', e);
  }
}

function saveDB() {
  fs.writeFileSync(DB_FILE, JSON.stringify(db, null, 2));
}

function cleanExpiredStories() {
  const dayMs = 24 * 60 * 60 * 1000;
  const now = Date.now();
  const before = db.stories.length;
  db.stories = db.stories.filter(s => now - s.createdAt < dayMs);
  if (db.stories.length !== before) saveDB();
}

app.use(express.static(path.join(__dirname, 'public')));

io.on('connection', (socket) => {
  let currentUser = null;
  cleanExpiredStories();

  function getSafeState() {
    const safeUsers = {};
    for (const [u, data] of Object.entries(db.users)) {
      safeUsers[u] = {
        username: data.username,
        isAdmin: ADMINS.has(data.username),
        banned: !!data.banned,
        muted: !!data.muted,
        verifiedChef: !!data.verifiedChef,
        flair: data.flair || ''
      };
    }
    return {
      users: safeUsers,
      posts: db.posts,
      stories: db.stories,
      kitchen: db.kitchen,
      orders: db.orders,
      mantras: db.mantras
    };
  }

  socket.emit('init_state', getSafeState());

  socket.on('register', ({ username, password }, cb) => {
    if (!USERNAME_REGEX.test(username)) {
      return cb({ ok: false, error: 'Username must be 1-25 chars (A-Z, a-z, 0-9, _ only).' });
    }
    if (!password || password.length < 3) {
      return cb({ ok: false, error: 'Password must be at least 3 characters.' });
    }
    if (db.users[username]) {
      return cb({ ok: false, error: 'Username already taken.' });
    }
    db.users[username] = {
      username,
      password,
      banned: false,
      muted: false,
      verifiedChef: ADMINS.has(username),
      flair: ADMINS.has(username) ? 'Srilaya Admin' : ''
    };
    saveDB();
    currentUser = username;
    io.emit('state_update', getSafeState());
    cb({ ok: true, user: getSafeState().users[username] });
  });

  socket.on('login', ({ username, password }, cb) => {
    const user = db.users[username];
    if (!user || user.password !== password) {
      return cb({ ok: false, error: 'Invalid username or password.' });
    }
    if (user.banned) {
      return cb({ ok: false, error: 'This account has been banned by an Admin.' });
    }
    currentUser = username;
    cb({ ok: true, user: getSafeState().users[username] });
  });

  function canPost() {
    if (!currentUser || !db.users[currentUser]) return false;
    if (db.users[currentUser].banned || db.users[currentUser].muted) return false;
    return true;
  }

  socket.on('create_post', ({ text, image }) => {
    if (!canPost() || (!text && !image)) return;
    db.posts.unshift({
      id: Date.now().toString() + Math.random().toString(36).slice(2, 6),
      author: currentUser,
      text: (text || '').slice(0, 1000),
      image: image || '',
      likes: [],
      comments: [],
      pinned: false,
      createdAt: Date.now()
    });
    saveDB();
    io.emit('state_update', getSafeState());
  });

  socket.on('toggle_like', (postId) => {
    if (!currentUser) return;
    const post = db.posts.find(p => p.id === postId);
    if (!post) return;
    const idx = post.likes.indexOf(currentUser);
    if (idx === -1) post.likes.push(currentUser);
    else post.likes.splice(idx, 1);
    saveDB();
    io.emit('state_update', getSafeState());
  });

  socket.on('add_comment', ({ postId, text }) => {
    if (!canPost() || !text) return;
    const post = db.posts.find(p => p.id === postId);
    if (!post) return;
    post.comments.push({
      author: currentUser,
      text: text.slice(0, 300),
      createdAt: Date.now()
    });
    saveDB();
    io.emit('state_update', getSafeState());
  });

  socket.on('create_story', ({ image, caption }) => {
    if (!canPost() || !image) return;
    db.stories.unshift({
      id: Date.now().toString() + Math.random().toString(36).slice(2, 6),
      author: currentUser,
      image,
      caption: (caption || '').slice(0, 120),
      createdAt: Date.now()
    });
    saveDB();
    io.emit('state_update', getSafeState());
  });

  socket.on('create_kitchen_item', ({ dishName, price, phone, address, image }) => {
    if (!canPost() || !dishName || !phone || !address || !image) return;
    db.kitchen.unshift({
      id: Date.now().toString() + Math.random().toString(36).slice(2, 6),
      seller: currentUser,
      dishName: dishName.slice(0, 100),
      price: (price || 'Contact for price').slice(0, 40),
      phone: phone.slice(0, 30),
      address: address.slice(0, 200),
      image,
      createdAt: Date.now()
    });
    saveDB();
    io.emit('state_update', getSafeState());
  });

  socket.on('place_order', ({ itemId, buyerPhone, buyerAddress }) => {
    if (!currentUser) return;
    const item = db.kitchen.find(k => k.id === itemId);
    if (!item) return;
    db.orders.unshift({
      id: Date.now().toString() + Math.random().toString(36).slice(2, 6),
      itemId: item.id,
      dishName: item.dishName,
      seller: item.seller,
      buyer: currentUser,
      buyerPhone: (buyerPhone || '').slice(0, 30),
      buyerAddress: (buyerAddress || '').slice(0, 200),
      status: 'Pending',
      createdAt: Date.now()
    });
    saveDB();
    io.emit('state_update', getSafeState());
  });

  socket.on('update_order_status', ({ orderId, status }) => {
    if (!currentUser) return;
    const order = db.orders.find(o => o.id === orderId);
    if (!order) return;
    if (order.seller === currentUser || ADMINS.has(currentUser)) {
      order.status = status;
      saveDB();
      io.emit('state_update', getSafeState());
    }
  });

  socket.on('create_mantra', ({ title, image, audio }) => {
    if (!canPost() || (!image && !audio)) return;
    db.mantras.unshift({
      id: Date.now().toString() + Math.random().toString(36).slice(2, 6),
      author: currentUser,
      title: (title || 'Sacred Mantra').slice(0, 100),
      image: image || '',
      audio: audio || '',
      createdAt: Date.now()
    });
    saveDB();
    io.emit('state_update', getSafeState());
  });

  socket.on('admin_action', (payload) => {
    if (!currentUser || !ADMINS.has(currentUser)) return;
    const { action, targetId, targetUser, value } = payload;

    if (action === 'delete_post') db.posts = db.posts.filter(p => p.id !== targetId);
    if (action === 'pin_post') {
      const p = db.posts.find(x => x.id === targetId);
      if (p) p.pinned = !p.pinned;
    }
    if (action === 'delete_story') db.stories = db.stories.filter(s => s.id !== targetId);
    if (action === 'delete_kitchen') db.kitchen = db.kitchen.filter(k => k.id !== targetId);
    if (action === 'delete_mantra') db.mantras = db.mantras.filter(m => m.id !== targetId);

    if (targetUser && db.users[targetUser] && !ADMINS.has(targetUser)) {
      if (action === 'toggle_ban') db.users[targetUser].banned = !db.users[targetUser].banned;
      if (action === 'toggle_mute') db.users[targetUser].muted = !db.users[targetUser].muted;
    }
    if (targetUser && db.users[targetUser]) {
      if (action === 'toggle_verify_chef') db.users[targetUser].verifiedChef = !db.users[targetUser].verifiedChef;
      if (action === 'set_flair') db.users[targetUser].flair = (value || '').slice(0, 30);
    }

    if (action === 'broadcast') {
      io.emit('admin_broadcast', { by: currentUser, message: (value || '').slice(0, 200) });
      return;
    }
    if (action === 'confetti') {
      io.emit('admin_confetti', { by: currentUser });
      return;
    }

    saveDB();
    io.emit('state_update', getSafeState());
  });
});

server.listen(PORT, '0.0.0.0', () => {
  console.log(`Srilaya running on port ${PORT}`);
});
