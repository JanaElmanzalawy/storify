const express = require('express');
const cors = require('cors');
const Database = require('better-sqlite3');
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const path = require('path');
const fs = require('fs');
const app = express(); app.use(cors()); app.use(express.json());
// Use Railway's mounted persistent volume when DATABASE_PATH is configured;
// keep the existing local database path unchanged for development.
const dbPath = process.env.DATABASE_PATH || path.join(__dirname,'storage.db');
fs.mkdirSync(path.dirname(dbPath), { recursive: true });
const db = new Database(dbPath);
db.pragma('journal_mode = WAL');
db.exec(`
CREATE TABLE IF NOT EXISTS users(id INTEGER PRIMARY KEY AUTOINCREMENT,orgId TEXT UNIQUE NOT NULL,name TEXT NOT NULL,email TEXT UNIQUE NOT NULL,password TEXT NOT NULL,role TEXT NOT NULL CHECK(role IN ('Borrower','Storekeeper','Administrator')),phone TEXT,active INTEGER DEFAULT 1,createdAt TEXT DEFAULT CURRENT_TIMESTAMP);
CREATE TABLE IF NOT EXISTS categories(id INTEGER PRIMARY KEY AUTOINCREMENT,name TEXT UNIQUE NOT NULL);
CREATE TABLE IF NOT EXISTS locations(id INTEGER PRIMARY KEY AUTOINCREMENT,name TEXT NOT NULL,room TEXT,shelf TEXT,bin TEXT);
CREATE TABLE IF NOT EXISTS items(id INTEGER PRIMARY KEY AUTOINCREMENT,name TEXT NOT NULL,description TEXT,categoryId INTEGER,locationId INTEGER,type TEXT NOT NULL CHECK(type IN ('Consumable','Non-consumable')),quantity INTEGER DEFAULT 1,threshold INTEGER DEFAULT 0,retired INTEGER DEFAULT 0,createdAt TEXT DEFAULT CURRENT_TIMESTAMP,FOREIGN KEY(categoryId) REFERENCES categories(id),FOREIGN KEY(locationId) REFERENCES locations(id));
CREATE TABLE IF NOT EXISTS units(id INTEGER PRIMARY KEY AUTOINCREMENT,unitCode TEXT UNIQUE NOT NULL,itemId INTEGER NOT NULL,status TEXT DEFAULT 'In Storage',holderId INTEGER,lastStatusChange TEXT DEFAULT CURRENT_TIMESTAMP,FOREIGN KEY(itemId) REFERENCES items(id),FOREIGN KEY(holderId) REFERENCES users(id));
CREATE TABLE IF NOT EXISTS reservations(id INTEGER PRIMARY KEY AUTOINCREMENT,reservationCode TEXT UNIQUE NOT NULL,userId INTEGER NOT NULL,unitId INTEGER NOT NULL,pickup TEXT NOT NULL,returnAt TEXT NOT NULL,status TEXT DEFAULT 'Confirmed',createdAt TEXT DEFAULT CURRENT_TIMESTAMP,FOREIGN KEY(userId) REFERENCES users(id),FOREIGN KEY(unitId) REFERENCES units(id));
CREATE TABLE IF NOT EXISTS loans(id INTEGER PRIMARY KEY AUTOINCREMENT,unitId INTEGER NOT NULL,userId INTEGER NOT NULL,reservationId INTEGER,dueAt TEXT NOT NULL,returnedAt TEXT,condition TEXT,note TEXT,FOREIGN KEY(unitId) REFERENCES units(id),FOREIGN KEY(userId) REFERENCES users(id));
CREATE TABLE IF NOT EXISTS consumable_requests(id INTEGER PRIMARY KEY AUTOINCREMENT,itemId INTEGER NOT NULL,userId INTEGER NOT NULL,quantity INTEGER NOT NULL,createdAt TEXT DEFAULT CURRENT_TIMESTAMP,FOREIGN KEY(itemId) REFERENCES items(id),FOREIGN KEY(userId) REFERENCES users(id));
CREATE TABLE IF NOT EXISTS damage_reports(id INTEGER PRIMARY KEY AUTOINCREMENT,unitId INTEGER NOT NULL,reporterId INTEGER NOT NULL,description TEXT NOT NULL,photo TEXT,createdAt TEXT DEFAULT CURRENT_TIMESTAMP,status TEXT DEFAULT 'Open',FOREIGN KEY(unitId) REFERENCES units(id),FOREIGN KEY(reporterId) REFERENCES users(id));
CREATE TABLE IF NOT EXISTS maintenance(id INTEGER PRIMARY KEY AUTOINCREMENT,unitId INTEGER NOT NULL,description TEXT,repairDate TEXT,cost REAL,status TEXT DEFAULT 'Needs Maintenance',createdAt TEXT DEFAULT CURRENT_TIMESTAMP,FOREIGN KEY(unitId) REFERENCES units(id));
CREATE TABLE IF NOT EXISTS alerts(id INTEGER PRIMARY KEY AUTOINCREMENT,title TEXT NOT NULL,message TEXT,kind TEXT DEFAULT 'info',read INTEGER DEFAULT 0,createdAt TEXT DEFAULT CURRENT_TIMESTAMP);
CREATE TABLE IF NOT EXISTS low_stock_state(itemId INTEGER PRIMARY KEY, isLow INTEGER NOT NULL DEFAULT 0, FOREIGN KEY(itemId) REFERENCES items(id));
CREATE TABLE IF NOT EXISTS movements(id INTEGER PRIMARY KEY AUTOINCREMENT,unitId INTEGER NOT NULL,fromStatus TEXT,toStatus TEXT,holderId INTEGER,note TEXT,createdAt TEXT DEFAULT CURRENT_TIMESTAMP,FOREIGN KEY(unitId) REFERENCES units(id));
CREATE TABLE IF NOT EXISTS audits(id INTEGER PRIMARY KEY AUTOINCREMENT,locationId INTEGER NOT NULL,startedBy INTEGER NOT NULL,status TEXT DEFAULT 'Open',notes TEXT,createdAt TEXT DEFAULT CURRENT_TIMESTAMP,FOREIGN KEY(locationId) REFERENCES locations(id));
`);
const count = db.prepare('SELECT COUNT(*) n FROM users').get().n;
if(!count){
 const addUser=db.prepare('INSERT INTO users(orgId,name,email,password,role,phone) VALUES(?,?,?,?,?,?)');
 [['BRW001','Alex Morgan','borrower@storify.demo','Borrower123!','Borrower','01000000001'],['STK001','Jordan Lee','storekeeper@storify.demo','Store123!','Storekeeper','01000000002'],['ADM001','Taylor Smith','admin@storify.demo','Admin123!','Administrator','01000000003']].forEach(u=>addUser.run(u[0],u[1],u[2],bcrypt.hashSync(u[3],10),u[4],u[5]));
 ['Electronics','Photography','Furniture','Tools','Stationery'].forEach(n=>db.prepare('INSERT INTO categories(name) VALUES(?)').run(n));
 [['Main Store','A','01','01'],['Media Lab','B','02','04'],['Workshop','C','01','02']].forEach(x=>db.prepare('INSERT INTO locations(name,room,shelf,bin) VALUES(?,?,?,?)').run(...x));
 const addItem=db.prepare('INSERT INTO items(name,description,categoryId,locationId,type,quantity,threshold) VALUES(?,?,?,?,?,?,?)');
 const samples=[['Canon EOS Camera','Mirrorless camera kit with lens.',2,2,'Non-consumable',1,0],['Wireless Microphone','Dual-channel wireless microphone set.',2,2,'Non-consumable',1,0],['Projector','Full HD classroom projector.',1,1,'Non-consumable',1,0],['Tripod Stand','Adjustable aluminium tripod.',2,2,'Non-consumable',1,0],['HDMI Cable','2 metre HDMI cable.',1,1,'Consumable',24,8],['A4 Paper Pack','500-sheet paper pack.',5,1,'Consumable',16,5],['Power Drill','Cordless workshop drill.',4,3,'Non-consumable',1,0],['Office Chair','Ergonomic adjustable chair.',3,1,'Non-consumable',1,0]];
 samples.forEach(x=>{const r=addItem.run(...x);if(x[4]==='Non-consumable'){const code='UNIT-'+String(r.lastInsertRowid).padStart(4,'0');db.prepare('INSERT INTO units(unitCode,itemId,status) VALUES(?,?,?)').run(code,r.lastInsertRowid,'In Storage');}});
 db.prepare("INSERT INTO alerts(title,message,kind) VALUES('Welcome to Storify','Your storage workspace is ready.','success')").run();
}
const SECRET=process.env.JWT_SECRET||'storify-local-development-secret-change-me';
function auth(req,res,next){const token=(req.headers.authorization||'').replace('Bearer ','');try{req.user=jwt.verify(token,SECRET);const user=db.prepare('SELECT id,orgId,name,email,role,phone,active FROM users WHERE id=?').get(req.user.id);if(!user||!user.active)return res.status(401).json({error:'Account unavailable'});req.user=user;next();}catch(e){res.status(401).json({error:'Please sign in again'});}}
function roles(...allowed){return (req,res,next)=>allowed.includes(req.user.role)?next():res.status(403).json({error:'You do not have permission for this action'});}
function syncLowStockAlert(item, quantity, threshold){
 if(!item) return;
 const isLow = Number(threshold)>0 && Number(quantity)<=Number(threshold);
 const previous = db.prepare('SELECT isLow FROM low_stock_state WHERE itemId=?').get(item.id);
 if(isLow){
  const message=`${item.name} has ${quantity} units in stock, at or below its threshold of ${threshold}. Please restock.`;
  const latest=db.prepare("SELECT id,read FROM alerts WHERE title='Low stock alert' AND message LIKE ? ORDER BY id DESC LIMIT 1").get(`${item.name} has %`);
  if(!previous && latest){
   // Adopt an alert created by an earlier version instead of duplicating it on migration.
   db.prepare('UPDATE alerts SET message=? WHERE id=?').run(message,latest.id);
  }else if(!previous || Number(previous.isLow)===0){
   db.prepare("INSERT INTO alerts(title,message,kind,read) VALUES('Low stock alert',?,'warning',0)").run(message);
  }else if(latest){
   // Keep the existing notification current without generating duplicates on every page load.
   db.prepare('UPDATE alerts SET message=? WHERE id=?').run(message,latest.id);
  }
  db.prepare('INSERT INTO low_stock_state(itemId,isLow) VALUES(?,1) ON CONFLICT(itemId) DO UPDATE SET isLow=1').run(item.id);
 }else{
  if(previous && Number(previous.isLow)===1){
   db.prepare("UPDATE alerts SET read=1 WHERE title='Low stock alert' AND message LIKE ? AND read=0").run(`${item.name} has %`);
  }
  db.prepare('INSERT INTO low_stock_state(itemId,isLow) VALUES(?,0) ON CONFLICT(itemId) DO UPDATE SET isLow=0').run(item.id);
 }
}
app.post('/api/auth/login',(req,res)=>{const {orgId,password}=req.body;const user=db.prepare('SELECT * FROM users WHERE orgId=?').get(orgId);if(!user||!user.active||!bcrypt.compareSync(password||'',user.password))return res.status(401).json({error:'Invalid organization ID or password'});const token=jwt.sign({id:user.id},SECRET,{expiresIn:'8h'});res.json({token,user:{id:user.id,orgId:user.orgId,name:user.name,email:user.email,role:user.role,phone:user.phone}});});
app.get('/api/me',auth,(req,res)=>res.json(req.user));
app.get('/api/summary',auth,(req,res)=>{const role=req.user.role;const own=role==='Borrower';res.json({items:db.prepare('SELECT COUNT(*) n FROM items WHERE retired=0').get().n,units:db.prepare("SELECT COUNT(*) n FROM units u WHERE u.status='In Storage' AND NOT EXISTS (SELECT 1 FROM reservations r WHERE r.unitId=u.id AND r.status='Confirmed' AND r.returnAt>datetime('now'))").get().n,borrowed:db.prepare("SELECT COUNT(*) n FROM units WHERE status IN ('Borrowed','Overdue')").get().n,overdue:db.prepare("SELECT COUNT(*) n FROM units WHERE status='Overdue'").get().n,reservations:db.prepare(`SELECT COUNT(*) n FROM reservations WHERE status='Confirmed' ${own?'AND userId=?':''}`).get(...(own?[req.user.id]:[])).n,users:role==='Administrator'?db.prepare('SELECT COUNT(*) n FROM users').get().n:undefined,alerts:db.prepare('SELECT COUNT(*) n FROM alerts WHERE read=0').get().n});});
app.get('/api/items',auth,(req,res)=>res.json(db.prepare(`SELECT i.*,c.name category,l.name location,(SELECT COUNT(*) FROM units u WHERE u.itemId=i.id AND u.status='In Storage' AND NOT EXISTS (SELECT 1 FROM reservations r WHERE r.unitId=u.id AND r.status='Confirmed' AND r.returnAt>datetime('now'))) available,(SELECT COUNT(*) FROM units u WHERE u.itemId=i.id AND u.status='In Storage' AND EXISTS (SELECT 1 FROM reservations r WHERE r.unitId=u.id AND r.status='Confirmed' AND r.returnAt>datetime('now'))) reserved,(SELECT COUNT(*) FROM units u WHERE u.itemId=i.id AND u.status='In Storage') inStorage FROM items i LEFT JOIN categories c ON c.id=i.categoryId LEFT JOIN locations l ON l.id=i.locationId WHERE i.retired=0 ORDER BY i.id DESC`).all()));
app.get('/api/items/:id/availability',auth,(req,res)=>{const item=db.prepare('SELECT id,type,quantity,retired FROM items WHERE id=?').get(req.params.id);if(!item||item.retired)return res.status(404).json({error:'Item not found'});if(item.type==='Consumable')return res.json({type:'Consumable',quantity:item.quantity,units:[]});const {pickup,returnAt}=req.query;if(!pickup||!returnAt||new Date(returnAt)<=new Date(pickup))return res.status(400).json({error:'Choose a valid pickup and return time'});const units=db.prepare('SELECT id,unitCode,status FROM units WHERE itemId=? ORDER BY id').all(item.id);const result=units.map(unit=>{const conflict=db.prepare("SELECT id,pickup,returnAt FROM reservations WHERE unitId=? AND status='Confirmed' AND pickup < ? AND returnAt > ? LIMIT 1").get(unit.id,returnAt,pickup);const available=unit.status==='In Storage'&&!conflict;return {...unit,available,conflict:conflict||null};});res.json({type:'Non-consumable',units:result,availableCount:result.filter(u=>u.available).length});});
app.post('/api/items',auth,roles('Storekeeper','Administrator'),(req,res)=>{const {name,description,categoryId,locationId,type,quantity,threshold}=req.body;if(!name||!categoryId||!locationId||!type)return res.status(400).json({error:'Complete all required fields'});const q=Math.max(1,Number(quantity)||1);const tx=db.transaction(()=>{const r=db.prepare('INSERT INTO items(name,description,categoryId,locationId,type,quantity,threshold) VALUES(?,?,?,?,?,?,?)').run(name,description||'',categoryId,locationId,type,q,Number(threshold)||0);if(type==='Non-consumable')for(let n=0;n<q;n++)db.prepare('INSERT INTO units(unitCode,itemId,status) VALUES(?,?,?)').run(`UNIT-${String(r.lastInsertRowid).padStart(4,'0')}-${n+1}`,r.lastInsertRowid,'In Storage');return r.lastInsertRowid;});res.json({id:tx()});});
app.get('/api/categories',auth,(req,res)=>res.json(db.prepare('SELECT * FROM categories ORDER BY name').all()));app.post('/api/categories',auth,roles('Storekeeper','Administrator'),(req,res)=>{try{const r=db.prepare('INSERT INTO categories(name) VALUES(?)').run(req.body.name);res.json({id:r.lastInsertRowid});}catch(e){res.status(400).json({error:'Category already exists'});}});
app.get('/api/locations',auth,(req,res)=>res.json(db.prepare('SELECT * FROM locations ORDER BY name').all()));
app.get('/api/units',auth,(req,res)=>res.json(db.prepare(`SELECT u.*,i.name itemName,i.categoryId,usr.name holder FROM units u JOIN items i ON i.id=u.itemId LEFT JOIN users usr ON usr.id=u.holderId ORDER BY u.id DESC`).all()));
app.get('/api/reservations',auth,(req,res)=>{const own=req.user.role==='Borrower';res.json(db.prepare(`SELECT r.*,u.unitCode,i.name itemName,usr.name borrower FROM reservations r JOIN units u ON u.id=r.unitId JOIN items i ON i.id=u.itemId JOIN users usr ON usr.id=r.userId ${own?'WHERE r.userId=?':''} ORDER BY r.pickup DESC`).all(...(own?[req.user.id]:[])));});
app.post('/api/reservations',auth,roles('Borrower'),(req,res)=>{const {unitId,pickup,returnAt}=req.body;if(!unitId||!pickup||!returnAt||new Date(returnAt)<=new Date(pickup))return res.status(400).json({error:'Choose a valid pickup and return time'});if(db.prepare("SELECT COUNT(*) n FROM units WHERE id=? AND status='In Storage'").get(unitId).n===0)return res.status(400).json({error:'This unit is not available'});if(db.prepare("SELECT COUNT(*) n FROM loans WHERE userId=? AND returnedAt IS NULL AND dueAt < datetime('now')").get(req.user.id).n)return res.status(400).json({error:'You have an overdue item and cannot reserve equipment'});const overlap=db.prepare("SELECT COUNT(*) n FROM reservations WHERE unitId=? AND status='Confirmed' AND pickup < ? AND returnAt > ?").get(unitId,returnAt,pickup).n;if(overlap)return res.status(409).json({error:'This unit is already reserved during that time'});const code='RES-'+Date.now().toString().slice(-8);const r=db.prepare('INSERT INTO reservations(reservationCode,userId,unitId,pickup,returnAt) VALUES(?,?,?,?,?)').run(code,req.user.id,unitId,pickup,returnAt);res.json({id:r.lastInsertRowid,code});});
app.patch('/api/reservations/:id/cancel',auth,(req,res)=>{const r=db.prepare('SELECT * FROM reservations WHERE id=?').get(req.params.id);if(!r)return res.status(404).json({error:'Reservation not found'});if(req.user.role==='Borrower'&&r.userId!==req.user.id)return res.status(403).json({error:'Not your reservation'});db.prepare("UPDATE reservations SET status='Cancelled' WHERE id=?").run(r.id);res.json({ok:true});});
app.post('/api/checkout',auth,roles('Storekeeper','Administrator'),(req,res)=>{const {unitCode,orgId,reservationId,dueAt}=req.body;const unit=db.prepare('SELECT * FROM units WHERE unitCode=?').get(unitCode);const borrower=db.prepare('SELECT * FROM users WHERE orgId=? AND role=\'Borrower\' AND active=1').get(orgId);if(!unit||!borrower)return res.status(400).json({error:'Valid unit code and borrower organization ID are required'});if(unit.status!=='In Storage'&&unit.status!=='Reserved')return res.status(400).json({error:`Unit cannot be checked out while ${unit.status}`});if(db.prepare("SELECT COUNT(*) n FROM units WHERE holderId=? AND status='Overdue'").get(borrower.id).n)return res.status(400).json({error:'Borrower has an overdue item'});const tx=db.transaction(()=>{const d=dueAt||new Date(Date.now()+7*86400000).toISOString();const r=db.prepare('INSERT INTO loans(unitId,userId,reservationId,dueAt) VALUES(?,?,?,?)').run(unit.id,borrower.id,reservationId||null,d);db.prepare("UPDATE units SET status='Borrowed',holderId=?,lastStatusChange=CURRENT_TIMESTAMP WHERE id=?").run(borrower.id,unit.id);db.prepare('INSERT INTO movements(unitId,fromStatus,toStatus,holderId,note) VALUES(?,?,?,?,?)').run(unit.id,unit.status,'Borrowed',borrower.id,'Checked out');const linkedReservation=reservationId
 ? db.prepare("SELECT * FROM reservations WHERE id=? AND unitId=? AND userId=?").get(reservationId,unit.id,borrower.id)
 : db.prepare("SELECT * FROM reservations WHERE unitId=? AND userId=? AND status='Confirmed' ORDER BY pickup DESC LIMIT 1").get(unit.id,borrower.id);
 if(linkedReservation) {
  db.prepare("UPDATE reservations SET status='Checked Out' WHERE id=?").run(linkedReservation.id);
  if(!reservationId) db.prepare("UPDATE loans SET reservationId=? WHERE id=?").run(linkedReservation.id,r.lastInsertRowid);
 }
 return r.lastInsertRowid;});res.json({loanId:tx()});});
app.post('/api/return',auth,roles('Storekeeper','Administrator'),(req,res)=>{const {unitCode,condition,note}=req.body;const unit=db.prepare('SELECT * FROM units WHERE unitCode=?').get(unitCode);if(!unit)return res.status(404).json({error:'Unknown unit ID'});const loan=db.prepare('SELECT * FROM loans WHERE unitId=? AND returnedAt IS NULL ORDER BY id DESC LIMIT 1').get(unit.id);if(!loan)return res.status(400).json({error:'This unit has no active loan'});const next=condition==='Damaged'?'Needs Maintenance':'In Storage';const tx=db.transaction(()=>{db.prepare('UPDATE loans SET returnedAt=CURRENT_TIMESTAMP,condition=?,note=? WHERE id=?').run(condition||'Good',note||'',loan.id);
 const reservation = loan.reservationId
  ? db.prepare('SELECT * FROM reservations WHERE id=?').get(loan.reservationId)
  : db.prepare("SELECT * FROM reservations WHERE unitId=? AND userId=? AND status IN ('Confirmed','Checked Out','Completed') ORDER BY pickup DESC LIMIT 1").get(unit.id,loan.userId);
 if(reservation) db.prepare("UPDATE reservations SET status='Returned' WHERE id=?").run(reservation.id);
 db.prepare('UPDATE units SET status=?,holderId=NULL,lastStatusChange=CURRENT_TIMESTAMP WHERE id=?').run(next,unit.id);db.prepare('INSERT INTO movements(unitId,fromStatus,toStatus,note) VALUES(?,?,?,?)').run(unit.id,unit.status,next,note||'Returned');if(condition==='Damaged'){db.prepare('INSERT INTO damage_reports(unitId,reporterId,description) VALUES(?,?,?)').run(unit.id,loan.userId,note||'Marked damaged on return');db.prepare('INSERT INTO maintenance(unitId,description,status) VALUES(?,?,?)').run(unit.id,note||'Damage recorded at return','Needs Maintenance');db.prepare("INSERT INTO alerts(title,message,kind) VALUES('Damaged item returned',?, 'warning')").run(`${unit.unitCode} requires maintenance.`);}});tx();res.json({status:next});});
app.post('/api/consumables/request',auth,(req,res)=>{const {itemId,quantity}=req.body;const item=db.prepare("SELECT * FROM items WHERE id=? AND type='Consumable' AND retired=0").get(itemId);const q=Number(quantity);if(!item||!Number.isInteger(q)||q<1)return res.status(400).json({error:'Invalid item or quantity'});if(q>item.quantity)return res.status(400).json({error:'Requested quantity exceeds available stock'});const tx=db.transaction(()=>{const newQuantity=item.quantity-q;db.prepare('UPDATE items SET quantity=? WHERE id=?').run(newQuantity,item.id);db.prepare('INSERT INTO consumable_requests(itemId,userId,quantity) VALUES(?,?,?)').run(item.id,req.user.id,q);syncLowStockAlert(item,newQuantity,item.threshold);});tx();res.json({ok:true});});
app.patch('/api/items/:id/threshold',auth,roles('Storekeeper','Administrator'),(req,res)=>{const itemId=Number(req.params.id);const threshold=Number(req.body.threshold);if(!Number.isInteger(itemId)||itemId<1||!Number.isInteger(threshold)||threshold<0)return res.status(400).json({error:'Enter a whole-number threshold of zero or greater'});const item=db.prepare("SELECT id,name,quantity,threshold FROM items WHERE id=? AND type='Consumable' AND retired=0").get(itemId);if(!item)return res.status(404).json({error:'Consumable item not found'});db.prepare('UPDATE items SET threshold=? WHERE id=?').run(threshold,itemId);syncLowStockAlert(item,item.quantity,threshold);res.json({ok:true,item:{id:item.id,name:item.name,quantity:item.quantity,threshold}});});
app.post('/api/consumables/:id/restock',auth,roles('Storekeeper','Administrator'),(req,res)=>{const itemId=Number(req.params.id);const q=Number(req.body.quantity);if(!Number.isInteger(itemId)||itemId<1||!Number.isInteger(q)||q<1)return res.status(400).json({error:'Enter a whole-number restock quantity greater than zero'});const item=db.prepare("SELECT id,name,quantity,threshold FROM items WHERE id=? AND type='Consumable' AND retired=0").get(itemId);if(!item)return res.status(404).json({error:'Consumable item not found'});const tx=db.transaction(()=>{const newQuantity=item.quantity+q;db.prepare('UPDATE items SET quantity=? WHERE id=?').run(newQuantity,item.id);db.prepare('INSERT INTO alerts(title,message,kind) VALUES(?,?,?)').run('Consumable stock restocked',`${item.name}: ${q} units added. New stock: ${newQuantity} units.`,newQuantity<=item.threshold?'warning':'success');syncLowStockAlert(item,newQuantity,item.threshold);return newQuantity;});const quantity=tx();res.json({ok:true,item:{id:item.id,name:item.name,quantity,threshold:item.threshold}});});
app.post('/api/items/:id/restock-units',auth,roles('Storekeeper','Administrator'),(req,res)=>{
 const itemId=Number(req.params.id);
 const quantity=Number(req.body.quantity);
 if(!Number.isInteger(itemId)||itemId<1||!Number.isInteger(quantity)||quantity<1)
  return res.status(400).json({error:'Enter a whole-number quantity greater than zero'});
 const item=db.prepare("SELECT id,name,quantity FROM items WHERE id=? AND type='Non-consumable' AND retired=0").get(itemId);
 if(!item) return res.status(404).json({error:'Non-consumable item not found'});
 const add=db.transaction(()=>{
  let next=db.prepare('SELECT COUNT(*) n FROM units WHERE itemId=?').get(itemId).n+1;
  const created=[];
  for(let i=0;i<quantity;i++){
   let unitCode;
   do { unitCode=`UNIT-${String(itemId).padStart(4,'0')}-${next++}`; }
   while(db.prepare('SELECT 1 FROM units WHERE unitCode=?').get(unitCode));
   const result=db.prepare("INSERT INTO units(unitCode,itemId,status) VALUES(?,?,'In Storage')").run(unitCode,itemId);
   created.push({id:result.lastInsertRowid,unitCode,status:'In Storage'});
  }
  db.prepare('UPDATE items SET quantity=COALESCE(quantity,0)+? WHERE id=?').run(quantity,itemId);
  return created;
 });
 const created=add();
 const total=db.prepare('SELECT COUNT(*) n FROM units WHERE itemId=?').get(itemId).n;
 const available=db.prepare("SELECT COUNT(*) n FROM units WHERE itemId=? AND status='In Storage' AND NOT EXISTS (SELECT 1 FROM reservations r WHERE r.unitId=units.id AND r.status='Confirmed' AND r.returnAt>datetime('now'))").get(itemId).n;
 res.json({ok:true,created, item:{id:itemId,name:item.name,totalUnits:total,availableUnits:available,quantity:total}});
});

app.post('/api/damage',auth,(req,res)=>{const {unitId,description}=req.body;if(!description)return res.status(400).json({error:'Describe the damage'});const u=db.prepare('SELECT * FROM units WHERE id=?').get(unitId);if(!u)return res.status(404).json({error:'Unit not found'});const r=db.prepare('INSERT INTO damage_reports(unitId,reporterId,description) VALUES(?,?,?)').run(unitId,req.user.id,description);db.prepare("UPDATE units SET status='Needs Maintenance',lastStatusChange=CURRENT_TIMESTAMP WHERE id=?").run(unitId);db.prepare("INSERT INTO alerts(title,message,kind) VALUES('New damage report',?,'warning')").run(`${u.unitCode}: ${description}`);res.json({id:r.lastInsertRowid});});
app.get('/api/maintenance',auth,roles('Storekeeper','Administrator'),(req,res)=>res.json(db.prepare('SELECT m.*,u.unitCode,i.name itemName FROM maintenance m JOIN units u ON u.id=m.unitId JOIN items i ON i.id=u.itemId ORDER BY m.id DESC').all()));
app.post('/api/maintenance/:id/repair',auth,roles('Storekeeper','Administrator'),(req,res)=>{const m=db.prepare('SELECT * FROM maintenance WHERE id=?').get(req.params.id);if(!m)return res.status(404).json({error:'Maintenance record not found'});const tx=db.transaction(()=>{db.prepare("UPDATE maintenance SET status='Repaired',repairDate=?,description=?,cost=? WHERE id=?").run(req.body.repairDate||new Date().toISOString().slice(0,10),req.body.description||m.description,Number(req.body.cost)||0,m.id);db.prepare("UPDATE units SET status='In Storage',holderId=NULL,lastStatusChange=CURRENT_TIMESTAMP WHERE id=?").run(m.unitId);db.prepare('INSERT INTO movements(unitId,fromStatus,toStatus,note) VALUES(?,?,?,?)').run(m.unitId,'Under Repair','In Storage','Repair completed');});tx();res.json({ok:true});});
app.get('/api/alerts',auth,roles('Storekeeper','Administrator'),(req,res)=>{
 // Reconcile existing consumables whenever the notification center is opened.
 // This also creates alerts for items that were already below threshold before
 // the low-stock alert feature was installed.
 const consumables=db.prepare("SELECT id,name,quantity,threshold FROM items WHERE type='Consumable' AND retired=0").all();
 for(const item of consumables) syncLowStockAlert(item,item.quantity,item.threshold);
 res.json(db.prepare('SELECT * FROM alerts ORDER BY id DESC').all());
});
app.patch('/api/alerts/:id/read',auth,roles('Storekeeper','Administrator'),(req,res)=>{db.prepare('UPDATE alerts SET read=1 WHERE id=?').run(req.params.id);res.json({ok:true});});
app.get('/api/users',auth,roles('Administrator'),(req,res)=>res.json(db.prepare('SELECT id,orgId,name,email,role,phone,active,createdAt FROM users ORDER BY id DESC').all()));
app.post('/api/users',auth,roles('Administrator'),(req,res)=>{const {orgId,name,email,password,role,phone}=req.body;if(!orgId||!name||!email||!password||!['Borrower','Storekeeper','Administrator'].includes(role))return res.status(400).json({error:'Complete all required fields'});try{const r=db.prepare('INSERT INTO users(orgId,name,email,password,role,phone) VALUES(?,?,?,?,?,?)').run(orgId,name,email,bcrypt.hashSync(password,10),role,phone||'');res.json({id:r.lastInsertRowid});}catch(e){res.status(409).json({error:'Organization ID or email already exists'});}});
app.patch('/api/users/:id/status',auth,roles('Administrator'),(req,res)=>{db.prepare('UPDATE users SET active=? WHERE id=?').run(req.body.active?1:0,req.params.id);res.json({ok:true});});
app.get('/api/movements',auth,roles('Storekeeper','Administrator'),(req,res)=>res.json(db.prepare('SELECT m.*,u.unitCode,i.name itemName,usr.name holder FROM movements m JOIN units u ON u.id=m.unitId JOIN items i ON i.id=u.itemId LEFT JOIN users usr ON usr.id=m.holderId ORDER BY m.id DESC LIMIT 100').all()));
app.get('/api/dashboard',auth,(req,res)=>{const loans=db.prepare(`SELECT l.*,u.unitCode,i.name itemName FROM loans l JOIN units u ON u.id=l.unitId JOIN items i ON i.id=u.itemId WHERE l.userId=? ORDER BY l.id DESC`).all(req.user.id);const reservations=db.prepare(`SELECT r.*,u.unitCode,i.name itemName FROM reservations r JOIN units u ON u.id=r.unitId JOIN items i ON i.id=u.itemId WHERE r.userId=? AND r.status='Confirmed' ORDER BY r.pickup`).all(req.user.id);res.json({loans,reservations});});
app.get('/api/reports',auth,roles('Storekeeper','Administrator'),(req,res)=>{res.json({byStatus:db.prepare('SELECT status,COUNT(*) count FROM units GROUP BY status').all(),byCategory:db.prepare('SELECT c.name,COUNT(i.id) count FROM categories c LEFT JOIN items i ON i.categoryId=c.id GROUP BY c.id').all(),damages:db.prepare('SELECT COUNT(*) n FROM damage_reports').get().n,loans:db.prepare('SELECT COUNT(*) n FROM loans').get().n,lowStock:db.prepare("SELECT name,quantity,threshold FROM items WHERE type='Consumable' AND quantity<=threshold").all()});});
app.put('/api/profile',auth,(req,res)=>{const {name,email,phone}=req.body;try{db.prepare('UPDATE users SET name=?,email=?,phone=? WHERE id=?').run(name||req.user.name,email||req.user.email,phone||'',req.user.id);res.json(db.prepare('SELECT id,orgId,name,email,role,phone FROM users WHERE id=?').get(req.user.id));}catch(e){res.status(409).json({error:'Email is already in use'});}});
app.get('/api/health',(req,res)=>res.json({ok:true}));
const dist=path.join(__dirname,'../dist');app.use(express.static(dist));app.get('*',(req,res)=>{if(req.path.startsWith('/api/'))return res.status(404).json({error:'API route not found'});res.sendFile(path.join(dist,'index.html'));});
const port=process.env.PORT||4000;app.listen(port,()=>console.log(`Storify API running on http://localhost:${port}`));
