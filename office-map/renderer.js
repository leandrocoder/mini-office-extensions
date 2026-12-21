// Office map extension: every office in a 3D world, live. Each office is a room with one desk per
// employee, and the status comes live from the app: who is working types at the computer, who is
// free sometimes gets up for a coffee, the sofa or a chat with a coworker, who is calling raises a
// hand and who is away is not there (walks out and in through the door).
//
// The rooms are low-poly 3D (three.js, in vendor/) and the camera turns around them; the people
// are 3D versions of the app's avatars (avatars/), dressed with each employee's look. The room
// colors and the back wall art come from the app (ext.art.room).
//
// Its icon on the activity bar opens the map on its own screen, and so does the palette (⌘P).
const SCRIPT_SRC = document.currentScript?.src || '';

MiniOffice.extension((ext) => {
  const Av = ext.art.avatar;
  const { T, ROOM_W, DESKS_PER_ROW, themeFor, hash, hsl, clamp, px, skyColor, drawRoom } = ext.art.room;

  // ---------- Engine (world, people, camera, drawing, input) ----------
  // Engine.init({ root, t, THREE, kit, getRooms, onOpen, onAnswer }) binds a screen; then open(), close(),
  // refresh(). getRooms() returns [{ key, name, look, agents: [{ id, name, profession,
  // appearance, status, doing, approval, stuck }] }], status 'working' | 'idle' | 'calling' | 'away'.
  const Engine = (() => {
    const GAP = 64; // corredor entre salas, em px do mundo
    const ROOM_COLS = 3;

    const STATUS_COLORS = { working: '#4ade80', idle: '#60a5fa', calling: '#facc15', away: '#6b7280' };
    const STATUS_ORDER = ['working', 'idle', 'calling', 'away'];

    // ---------- util ----------
    const rand = (a, b) => a + Math.random() * (b - a);
    const pick = (arr) => arr[Math.floor(Math.random() * arr.length)];

    let opts = null; // { root, t, getRooms, onOpen }
    const t = (key, vars) => opts.t(key, vars);

    // ---------- mundo ----------
    let rooms = [];
    const people = new Map(); // id do agente -> estado de animação (sobrevive a reconstruções)
    let worldW = 0;
    let worldH = 0;
    let layoutSig = '';

    function newPerson(d) {
      return {
        id: d.id,
        seed: hash(d.id),
        name: d.name,
        profession: d.profession,
        look: '',
        app: null,
        status: d.status,
        live: '',
        room: null,
        desk: null,
        visible: d.status !== 'away',
        x: 0,
        y: 0,
        queue: [],
        cur: null,
        pose: 'sit',
        dir: 'up',
        seated: true,
        atSeat: true,
        bubble: null,
        alpha: 1,
        fade: 0,
        next: performance.now() / 1000 + rand(2, 12),
        doing: '',
        placed: false,
      };
    }

    // Monta as salas de novo quando muda quem está em qual escritório. Quem continua na
    // mesma mesa não perde o que estava fazendo.
    function rebuild(data) {
      const seen = new Set();
      rooms = [];
      const list = data.filter((r) => r.agents.length);
      list.forEach((r, idx) => {
        const rows = Math.max(1, Math.ceil(r.agents.length / DESKS_PER_ROW));
        const room = {
          key: r.key,
          name: r.name,
          W: ROOM_W,
          H: 6 + rows * 3,
          theme: themeFor(idx, r.look),
          desks: [],
          agents: [],
          doorX: 8,
          ox: 0,
          oy: 0,
          sofa: [null, null],
        };
        r.agents.forEach((d, i) => {
          const c = i % DESKS_PER_ROW;
          const row = Math.floor(i / DESKS_PER_ROW);
          const desk = { tx: 2 + c * 3, ty: 4 + row * 3 };
          desk.seatX = desk.tx * T + 16;
          desk.seatY = (desk.ty + 1) * T + 11;
          let p = people.get(d.id);
          if (!p) {
            p = newPerson(d);
            people.set(d.id, p);
          }
          const moved = p.room?.key !== room.key || p.desk?.tx !== desk.tx || p.desk?.ty !== desk.ty;
          p.room = room;
          p.desk = desk;
          desk.owner = p;
          if (!p.placed || moved) {
            // Mesa nova (ou primeira vez): já aparece sentado, sem andar pela sala.
            p.placed = true;
            p.x = desk.seatX;
            p.y = desk.seatY;
            p.queue = [];
            p.cur = null;
            p.atSeat = true;
            p.fade = 0;
            p.alpha = 1;
            p.visible = d.status !== 'away';
            p.status = d.status;
          }
          room.desks.push(desk);
          room.agents.push(p);
          seen.add(d.id);
        });
        buildGrid(room);
        rooms.push(room);
      });
      for (const [id, p] of [...people]) {
        if (seen.has(id)) continue;
        dropPersonGl(p);
        people.delete(id);
      }

      let y = GAP;
      for (let i = 0; i < rooms.length; i += ROOM_COLS) {
        const rowRooms = rooms.slice(i, i + ROOM_COLS);
        const rowH = Math.max(...rowRooms.map((r) => r.H)) * T;
        rowRooms.forEach((r, c) => {
          r.ox = GAP + c * (ROOM_W * T + GAP);
          r.oy = y + (rowH - r.H * T);
        });
        y += rowH + GAP;
      }
      worldW = GAP + Math.min(ROOM_COLS, Math.max(1, rooms.length)) * (ROOM_W * T + GAP);
      worldH = Math.max(y, GAP * 2);
      buildScene();
      updateNone();
      if (selected && !people.has(selected.id)) select(null);
      if (follow && !people.has(follow.id)) follow = null;
    }

    // Lê o estado do app: refaz o layout se preciso e passa os status novos para cada um.
    function sync() {
      dirty = false;
      const data = opts.getRooms();
      const sig = JSON.stringify(data.filter((r) => r.agents.length).map((r) => [r.key, r.name, r.look || null, r.agents.map((a) => a.id)]));
      const first = !layoutSig;
      if (sig !== layoutSig) {
        layoutSig = sig;
        rebuild(data);
        if (first) Object.assign(cam, fitAll());
      }
      for (const r of data) {
        for (const d of r.agents) {
          const p = people.get(d.id);
          if (!p) continue;
          p.name = d.name;
          p.profession = d.profession;
          p.live = d.doing || '';
          p.approval = !!d.approval;
          p.stuck = d.stuck || null;
          const look = JSON.stringify(d.appearance || null);
          if (p.look !== look) {
            p.look = look;
            p.app = Av.normalizeAppearance(d.appearance);
            dropPersonGl(p); // dressed again on the next draw
          }
          setStatus(p, d.status);
        }
      }
      refreshUi();
    }

    function buildGrid(room) {
      const { W, H } = room;
      const g = [];
      for (let y = 0; y <= H + 1; y++) {
        g.push([]);
        for (let x = 0; x < W; x++) g[y].push(y >= 3 && y < H);
      }
      for (const d of room.desks) {
        g[d.ty][d.tx] = false;
        g[d.ty][d.tx + 1] = false;
        g[d.ty + 1][d.tx] = g[d.ty + 1][d.tx + 1] = false; // the chair: only its owner goes there
      }
      g[3][17] = false; // máquina de café
      g[3][14] = g[3][15] = g[3][16] = false; // sofá
      g[3][0] = false; // planta
      g[H - 1][0] = false;
      g[H - 1][17] = false;
      g[H][room.doorX] = g[H][room.doorX + 1] = true;
      g[H + 1][room.doorX] = g[H + 1][room.doorX + 1] = true;
      room.grid = g;
    }

    function findPath(room, from, to) {
      const g = room.grid;
      const H = g.length;
      const W = g[0].length;
      const key = (x, y) => y * W + x;
      const prev = new Map();
      const q = [from];
      prev.set(key(from.x, from.y), null);
      while (q.length) {
        const c = q.shift();
        if (c.x === to.x && c.y === to.y) break;
        for (const [dx, dy] of [
          [1, 0],
          [-1, 0],
          [0, 1],
          [0, -1],
        ]) {
          const nx = c.x + dx;
          const ny = c.y + dy;
          if (nx < 0 || ny < 0 || nx >= W || ny >= H) continue;
          const k = key(nx, ny);
          if (prev.has(k)) continue;
          if (!g[ny][nx] && !(nx === to.x && ny === to.y)) continue;
          prev.set(k, c);
          q.push({ x: nx, y: ny });
        }
      }
      if (!prev.has(key(to.x, to.y))) return [];
      const path = [];
      let c = to;
      while (c) {
        path.unshift(c);
        c = prev.get(key(c.x, c.y));
      }
      return path;
    }

    const tileCenter = (tile) => ({ x: tile.x * T + 8, y: tile.y * T + 11 });
    const tileOf = (p) => ({ x: clamp(Math.floor(p.x / T), 0, ROOM_W - 1), y: clamp(Math.floor(p.y / T), 0, p.room.H + 1) });

    // ---------- comportamento ----------
    function basePose(p) {
      if (p.status === 'working') return { pose: 'type', dir: 'up', seated: true, bubble: null, doing: '' };
      if (p.status === 'calling') return { pose: 'raise_hand', dir: 'up', seated: true, bubble: '!', doing: '' };
      return { pose: 'sit', dir: 'up', seated: true, bubble: null, doing: t('map.doing.waitingTask') };
    }

    const walkTo = (tile, endPx, doing) => ({ type: 'walk', tile, endPx, doing });

    function goSeat(p) {
      const d = p.desk;
      return walkTo({ x: d.tx, y: d.ty + 1 }, { x: d.seatX, y: d.seatY }, t('map.doing.backToDesk'));
    }

    // Só quem está livre levanta da mesa: quem está trabalhando fica digitando.
    function chooseActivity(p) {
      if (p.status !== 'idle') return null;
      const room = p.room;
      const roll = Math.random();
      // One person at a time at the coffee machine, and one visitor per desk.
      const taken = (spot) => room.agents.some((o) => o !== p && [o.cur, ...o.queue].some((s) => s?.spot === spot));
      if (roll < 0.3 && !taken('coffee')) return coffee(p);
      if (roll < 0.55) {
        const seat = room.sofa[0] ? (room.sofa[1] ? -1 : 1) : 0;
        if (seat >= 0) return sofa(p, seat);
      }
      if (roll < 0.82) {
        const mates = room.agents.filter((o) => o !== p && o.visible && o.atSeat && !taken(o.id));
        if (mates.length) return visit(p, pick(mates));
      }
      // Up from the chair, behind it.
      return [
        walkTo({ x: p.desk.tx + 1, y: p.desk.ty + 2 }, null, t('map.doing.stretching')),
        { type: 'pose', pose: 'stretch', dir: 'down', seated: false, dur: 3, doing: t('map.doing.stretching') },
        goSeat(p),
      ];
    }

    function coffee(p) {
      return [
        walkTo({ x: 17, y: 4 }, { x: 17 * T + 9, y: 4 * T + 2 }, t('map.doing.goingCoffee')), // within reach of the machine
        { type: 'pose', pose: 'use', dir: 'up', seated: false, dur: 2.5, doing: t('map.doing.makingCoffee') },
        { type: 'pose', pose: 'drink', dir: 'down', seated: false, dur: 3, spot: 'coffee', doing: t('map.doing.drinkingCoffee') },
        goSeat(p),
        { type: 'pose', pose: 'drink', dir: 'up', seated: true, dur: 4, doing: t('map.doing.drinkingAtDesk') },
      ];
    }

    function sofa(p, seat) {
      const sx = 14 * T + (seat === 0 ? 14 : 34);
      return [
        walkTo({ x: seat === 0 ? 14 : 16, y: 4 }, { x: sx, y: 3 * T + 9 }, t('map.doing.goingSofa')),
        { type: 'sofa', seat, pose: 'sit', dir: 'down', seated: true, dur: rand(6, 11), doing: t('map.doing.resting') },
        goSeat(p),
      ];
    }

    function visit(p, mate) {
      const d = mate.desk;
      return [
        walkTo({ x: d.tx + (Math.random() < 0.5 ? 0 : 1), y: d.ty + 2 }, null, t('map.doing.goingTalk', { name: mate.name })),
        {
          type: 'pose',
          pose: 'talk',
          dir: 'up',
          seated: false,
          dur: rand(3.5, 6),
          bubble: '…',
          spot: mate.id,
          doing: t('map.doing.talking', { name: mate.name }),
        },
        goSeat(p),
      ];
    }

    function setStatus(p, status) {
      if (p.status === status) return;
      p.status = status;
      releaseSofa(p);
      if (status === 'away') {
        if (!p.visible) return;
        p.queue = [walkTo({ x: p.room.doorX, y: p.room.H + 1 }, null, t('map.doing.leaving')), { type: 'leave' }];
        p.cur = null;
        p.atSeat = false;
        return;
      }
      if (!p.visible) {
        // Chega pela porta, vindo do corredor.
        p.visible = true;
        p.alpha = 0;
        p.fade = 1;
        p.x = (p.room.doorX + (Math.random() < 0.5 ? 0 : 1)) * T + 8;
        p.y = (p.room.H + 1) * T + 11;
        p.atSeat = false;
        p.queue = [{ ...goSeat(p), doing: t('map.doing.arriving') }];
        p.cur = null;
        return;
      }
      if (p.fade < 0) p.fade = 1; // estava saindo e voltou: desiste de sair
      if (!p.atSeat || p.cur) {
        p.queue = [goSeat(p)];
        p.cur = null;
      }
      if (p.atSeat) applyPose(p, basePose(p));
    }

    function releaseSofa(p) {
      const s = p.room?.sofa;
      if (!s) return;
      if (s[0] === p) s[0] = null;
      if (s[1] === p) s[1] = null;
    }

    function applyPose(p, pose) {
      p.pose = pose.pose;
      p.dir = pose.dir;
      p.seated = !!pose.seated;
      p.bubble = pose.bubble || null;
      p.doing = pose.doing || '';
    }

    function startStep(p, step, now) {
      const fromSeat = p.seated;
      p.cur = step;
      step.start = now;
      p.atSeat = false;
      if (step.type === 'walk') {
        const path = findPath(p.room, tileOf(p), step.tile);
        // Out of the chair by its side (the first tile's center), not through its back.
        step.points = path.slice(fromSeat && p.y > 4 * T ? 0 : 1).map(tileCenter);
        if (step.endPx) step.points.push(step.endPx);
        p.seated = false;
        p.bubble = null;
        p.doing = step.doing || '';
      } else if (step.type === 'pose' || step.type === 'sofa') {
        if (step.type === 'sofa') p.room.sofa[step.seat] = p;
        applyPose(p, step);
      } else if (step.type === 'leave') {
        p.fade = -1;
      }
    }

    function update(p, now, dt) {
      if (!p.visible) return;
      if (p.fade) {
        p.alpha = clamp(p.alpha + p.fade * dt * 2.5, 0, 1);
        if (p.fade > 0 && p.alpha >= 1) p.fade = 0;
        if (p.fade < 0 && p.alpha <= 0) {
          p.fade = 0;
          p.visible = false;
          p.cur = null;
          p.queue = [];
          p.x = p.desk.seatX;
          p.y = p.desk.seatY;
          p.atSeat = true;
          return;
        }
      }

      if (!p.cur && p.queue.length) startStep(p, p.queue.shift(), now);

      const step = p.cur;
      if (!step) {
        // Na mesa: pose de base e, de vez em quando, uma atividade.
        const sitting = Math.abs(p.x - p.desk.seatX) < 1 && Math.abs(p.y - p.desk.seatY) < 1;
        if (!sitting) {
          p.queue.push(goSeat(p));
          return;
        }
        p.atSeat = true;
        applyPose(p, basePose(p));
        if (now > p.next) {
          p.next = now + rand(7, 18);
          const act = chooseActivity(p);
          if (act) p.queue.push(...act);
        }
        return;
      }

      if (step.type === 'walk') {
        let budget = 42 * dt;
        while (budget > 0 && step.points.length) {
          const pt = step.points[0];
          const dx = pt.x - p.x;
          const dy = pt.y - p.y;
          const dist = Math.hypot(dx, dy);
          if (Math.abs(dx) > Math.abs(dy)) p.dir = dx > 0 ? 'right' : 'left';
          else if (dist > 0.01) p.dir = dy > 0 ? 'down' : 'up';
          if (dist > 0.01) p.heading = Math.atan2(dx, dy);
          if (dist <= budget) {
            p.x = pt.x;
            p.y = pt.y;
            budget -= dist;
            step.points.shift();
          } else {
            p.x += (dx / dist) * budget;
            p.y += (dy / dist) * budget;
            budget = 0;
          }
        }
        p.pose = 'walk';
        if (!step.points.length) p.cur = null;
        return;
      }

      if ((step.type === 'pose' || step.type === 'sofa') && now - step.start >= step.dur) {
        if (step.type === 'sofa') releaseSofa(p);
        p.cur = null;
        p.bubble = null;
      }
    }
    // ---------- 3D scene ----------
    // World units are the old 2D pixels: x goes right, the old y is z (toward the camera at the
    // start) and y is up. The back wall is the 48 px strip at the top of each room in 2D, now
    // standing up; the floor starts behind it, at z = 3 tiles.
    const WALL_H = 48;
    const WALL_T = 4;
    const FOV = 32;
    const PITCH_MIN = (24 * Math.PI) / 180;
    const PITCH_MAX = (78 * Math.PI) / 180;
    const PITCH_START = (52 * Math.PI) / 180;
    const SCALE_MAX = 8; // the closest zoom, in screen px per world unit
    const IDLE_FPS = 30; // nothing walks and the camera is still: draw at most this often
    const CODE_COLORS = ['#7dd3fc', '#f9a8d4', '#86efac', '#fde68a', '#c4b5fd'];

    let THREE = null;
    let gl = null; // { renderer, scene, camera, world, people, hemi, sun, raycaster, unitBox, mats, ... }

    // "hsl(h s% l%)" of the room art as hex, for three.js colors.
    function hslHex(h, s, l) {
      s /= 100;
      l /= 100;
      const k = (n) => (n + h / 30) % 12;
      const a = s * Math.min(l, 1 - l);
      const f = (n) => Math.round(255 * (l - a * Math.max(-1, Math.min(k(n) - 3, Math.min(9 - k(n), 1)))));
      return `#${[f(0), f(8), f(4)].map((v) => v.toString(16).padStart(2, '0')).join('')}`;
    }

    function pixelTexture(canvas, repeat) {
      const tex = new THREE.CanvasTexture(canvas);
      tex.colorSpace = THREE.SRGBColorSpace;
      tex.magFilter = THREE.NearestFilter;
      tex.minFilter = repeat ? THREE.LinearMipmapLinearFilter : THREE.NearestFilter;
      tex.generateMipmaps = !!repeat;
      if (repeat) {
        tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
        tex.anisotropy = 4;
      }
      return tex;
    }

    // Lit material of a flat color, shared inside the scene (freed with it).
    function mat(color) {
      let m = gl.mats.get(color);
      if (!m) {
        m = new THREE.MeshLambertMaterial({ color });
        gl.mats.set(color, m);
      }
      return m;
    }

    // A box from corner (x0, y0, z0) to (x1, y1, z1). material: one or six (+x, -x, +y, -y, +z, -z).
    function box(parent, material, x0, y0, z0, x1, y1, z1) {
      const m = new THREE.Mesh(gl.unitBox, typeof material === 'string' ? mat(material) : material);
      m.scale.set(x1 - x0, y1 - y0, z1 - z0);
      m.position.set((x0 + x1) / 2, (y0 + y1) / 2, (z0 + z1) / 2);
      parent.add(m);
      return m;
    }

    function canvasOf(w, h) {
      const c = document.createElement('canvas');
      c.width = w;
      c.height = h;
      return c;
    }

    function createGl(root) {
      const canvas = document.createElement('canvas');
      canvas.className = 'om-gl';
      root.prepend(canvas);
      let renderer;
      try {
        renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'low-power' });
      } catch (err) {
        canvas.remove();
        throw err;
      }
      renderer.setPixelRatio(Math.min(2, window.devicePixelRatio || 1));
      renderer.setClearColor('#171a22');
      const scene = new THREE.Scene();
      const camera = new THREE.PerspectiveCamera(FOV, 1, 1, 20000);
      const hemi = new THREE.HemisphereLight('#ffffff', '#8a8273', 2);
      const sun = new THREE.DirectionalLight('#ffffff', 1.6);
      sun.position.set(-0.45, 1, 0.75);
      scene.add(hemi, sun);
      const world = new THREE.Group();
      const crowd = new THREE.Group();
      scene.add(world, crowd);
      gl = {
        canvas,
        renderer,
        scene,
        camera,
        world,
        crowd,
        hemi,
        sun,
        raycaster: new THREE.Raycaster(),
        unitBox: new THREE.BoxGeometry(1, 1, 1),
        disc: new THREE.CircleGeometry(1, 20).rotateX(-Math.PI / 2),
        ring: new THREE.RingGeometry(0.82, 1, 28).rotateX(-Math.PI / 2),
        plane: new THREE.PlaneGeometry(1, 1),
        mats: new Map(),
        disposables: [],
        walls: [],
        screens: [],
        backWalls: [],
        lightAt: 0,
        night: false,
      };
    }

    function disposeWorld() {
      if (!gl) return;
      gl.world.clear();
      for (const m of gl.mats.values()) m.dispose();
      gl.mats.clear();
      for (const d of gl.disposables) d.dispose();
      gl.disposables = [];
      gl.walls = [];
      gl.screens = [];
      gl.backWalls = [];
    }

    function dropPersonGl(p) {
      if (!p.gl) return;
      gl?.crowd.remove(p.gl.shadow, p.gl.ring);
      p.gl.avatar.dispose();
      p.gl.shadow.material.dispose();
      p.gl.ring.material.dispose();
      p.gl = null;
    }

    // Frees the WebGL context and everything on it (the screen closed or is built again).
    function disposeGl() {
      if (!gl) return;
      disposeWorld();
      for (const p of people.values()) dropPersonGl(p);
      gl.unitBox.dispose();
      gl.disc.dispose();
      gl.ring.dispose();
      gl.plane.dispose();
      gl.renderer.dispose();
      gl.renderer.forceContextLoss();
      gl.canvas.remove();
      gl = null;
      layoutSig = ''; // the next open builds the scene again
    }

    // The floor of a room: the same patterns as the room art, plus the rug and the doormat.
    function floorCanvas(r) {
      const th = r.theme;
      const c = canvasOf(r.W * T, (r.H - 3) * T);
      const ctx = c.getContext('2d');
      const hc = hash(r.key);
      for (let ty = 3; ty < r.H; ty++) {
        for (let tx = 0; tx < r.W; tx++) {
          const x = tx * T;
          const y = (ty - 3) * T;
          if (th.style === 'wood') {
            for (let k = 0; k < 4; k++) {
              px(ctx, k % 2 ? th.fb : th.fa, x, y + k * 4, T, 4);
              px(ctx, 'rgba(0,0,0,0.12)', x, y + k * 4 + 3, T, 1);
              px(ctx, 'rgba(0,0,0,0.12)', x + ((tx * 7 + ty * 3 + k * 5) % 16), y + k * 4, 1, 3);
            }
          } else if (th.style === 'tile') {
            px(ctx, (tx + ty) % 2 ? th.fa : th.fb, x, y, T, T);
            px(ctx, 'rgba(0,0,0,0.08)', x, y, T, 1);
            px(ctx, 'rgba(0,0,0,0.08)', x, y, 1, T);
          } else {
            px(ctx, th.fa, x, y, T, T);
            const h = hash(`${tx},${ty}`);
            for (let k = 0; k < 4; k++) px(ctx, th.fb, x + ((h >> (k * 4)) & 15), y + ((h >> (k * 4 + 2)) & 15), 1, 1);
          }
        }
      }
      if (r.H > 9) {
        const y = 3 * T;
        px(ctx, 'rgba(0,0,0,0.08)', 14 * T + 2, y + 2, 4 * T - 4, (r.H - 8) * T);
        px(ctx, hsl((hc >> 6) % 360, 18, 46), 14 * T + 4, y + 4, 4 * T - 8, (r.H - 8) * T - 4);
        px(ctx, hsl((hc >> 6) % 360, 18, 54), 14 * T + 7, y + 7, 4 * T - 14, (r.H - 8) * T - 10);
      }
      const H = (r.H - 3) * T;
      px(ctx, '#6b4f3a', r.doorX * T + 2, H - 7, 28, 6);
      px(ctx, '#7d5d45', r.doorX * T + 4, H - 6, 24, 4);
      return c;
    }

    // The back wall as the room art draws it (windows with the sky, whiteboard, clock, painting).
    function paintBackWall(r, canvas) {
      const ctx = canvas.getContext('2d');
      ctx.clearRect(0, 0, canvas.width, canvas.height);
      const [skyA, skyB, night] = skyColor();
      drawRoom(ctx, { key: r.key, W: r.W, H: r.H, theme: r.theme, doorX: r.doorX, ox: 0, oy: 0 }, skyA, skyB, night);
    }

    // Side and front walls: the wall colors without the decoration.
    function plainWallCanvas(th) {
      const c = canvasOf(4, WALL_H);
      const ctx = c.getContext('2d');
      px(ctx, th.wall, 0, 0, 4, WALL_H);
      px(ctx, th.wallD, 0, 30, 4, 14);
      px(ctx, th.trim, 0, 29, 4, 1);
      px(ctx, th.trim, 0, 44, 4, 4);
      px(ctx, th.trim, 0, 0, 4, 4);
      return c;
    }

    function plant(parent, x, z, big) {
      const pot = new THREE.Mesh(new THREE.CylinderGeometry(4.5, 3.6, 7, 8), mat('#8b5a3c'));
      pot.position.set(x, 3.5, z);
      const rim = new THREE.Mesh(new THREE.CylinderGeometry(5, 5, 1.2, 8), mat('#a36a47'));
      rim.position.set(x, 7, z);
      const leaves = new THREE.Mesh(new THREE.IcosahedronGeometry(big ? 7.5 : 5.5, 0), new THREE.MeshLambertMaterial({ color: '#4fa85d', flatShading: true }));
      leaves.position.set(x, big ? 16 : 12, z);
      leaves.scale.set(1, big ? 1.35 : 1, 1);
      leaves.rotation.y = (x + z) * 0.37;
      const top = new THREE.Mesh(new THREE.IcosahedronGeometry(big ? 4.5 : 3.2, 0), new THREE.MeshLambertMaterial({ color: '#3f8f4e', flatShading: true }));
      top.position.set(x + 2, big ? 24 : 16, z - 1);
      parent.add(pot, rim, leaves, top);
      gl.disposables.push(pot.geometry, rim.geometry, leaves.geometry, leaves.material, top.geometry, top.material);
    }

    function buildRoom(r) {
      const g = new THREE.Group();
      g.position.set(r.ox, 0, r.oy);
      gl.world.add(g);
      const th = r.theme;
      const W = r.W * T;
      const H = r.H * T;
      const back = 3 * T;

      // floor
      const floorTex = pixelTexture(floorCanvas(r));
      const floorMat = new THREE.MeshLambertMaterial({ map: floorTex });
      const floor = new THREE.Mesh(gl.plane, floorMat);
      floor.rotation.x = -Math.PI / 2;
      floor.scale.set(W, H - back, 1);
      floor.position.set(W / 2, 0.05, back + (H - back) / 2);
      g.add(floor);
      gl.disposables.push(floorTex, floorMat);

      // walls: each knows which way it faces, to drop when it stands between the camera and the room
      const outer = mat('#2c2b36');
      const cut = mat(th.trim);
      const backCanvas = canvasOf(W, WALL_H);
      paintBackWall(r, backCanvas);
      const backTex = pixelTexture(backCanvas);
      const backMat = new THREE.MeshLambertMaterial({ map: backTex });
      const plainTex = pixelTexture(plainWallCanvas(th));
      const plainMat = new THREE.MeshLambertMaterial({ map: plainTex });
      gl.disposables.push(backTex, backMat, plainTex, plainMat);
      gl.backWalls.push({ r, canvas: backCanvas, tex: backTex });
      const faces = (inner, side) => {
        const list = [outer, outer, cut, outer, outer, outer];
        list[side] = inner;
        return list;
      };
      // (nx, nz): the way the wall faces, out of the room. y0 > 0: the piece over the door.
      const wall = (nx, nz, material, x0, z0, x1, z1, y0 = 0) => {
        const mesh = box(g, material, x0, y0, z0, x1, WALL_H, z1);
        gl.walls.push({ mesh, nx, nz, y0, full: material, cut, standing: true });
      };
      wall(0, -1, faces(backMat, 4), -WALL_T, back - WALL_T, W + WALL_T, back);
      wall(-1, 0, faces(plainMat, 0), -WALL_T, back - WALL_T, 0, H + WALL_T);
      wall(1, 0, faces(plainMat, 1), W, back - WALL_T, W + WALL_T, H + WALL_T);
      wall(0, 1, faces(plainMat, 5), -WALL_T, H, r.doorX * T, H + WALL_T);
      wall(0, 1, faces(plainMat, 5), (r.doorX + 2) * T, H, W + WALL_T, H + WALL_T);
      wall(0, 1, faces(plainMat, 5), r.doorX * T, H, (r.doorX + 2) * T, H + WALL_T, WALL_H - 8);

      // sofa, against the back wall
      const hc = hash(r.key);
      const sofaH = th.sofa ?? (hc >> 4) % 360;
      const sofaC = hslHex(sofaH, 35, 42);
      const sofaL = hslHex(sofaH, 35, 52);
      const sx = 14 * T;
      box(g, sofaC, sx + 2, 0, back, sx + 46, 7, back + 16);
      box(g, sofaL, sx + 5, 7, back + 5, sx + 43, 9, back + 16);
      box(g, sofaC, sx + 2, 7, back, sx + 46, 21, back + 5);
      box(g, sofaL, sx + 3, 19, back + 0.5, sx + 45, 21.5, back + 4.5);
      box(g, sofaC, sx, 0, back, sx + 5, 13, back + 16);
      box(g, sofaC, sx + 43, 0, back, sx + 48, 13, back + 16);

      // coffee machine
      const cx = 17 * T + 1;
      box(g, '#3d4049', cx, 0, back, cx + 14, 28, back + 10);
      box(g, '#555a66', cx + 1, 19, back + 10, cx + 13, 27, back + 10.5);
      box(g, '#222222', cx + 3, 6, back + 10, cx + 11, 16, back + 10.5);
      box(g, '#f8f8f8', cx + 5, 6, back + 7, cx + 9, 10, back + 11);
      box(g, '#ef4444', cx + 10, 23, back + 10.4, cx + 12, 25, back + 10.8);
      box(g, '#4ade80', cx + 2, 23, back + 10.4, cx + 4, 25, back + 10.8);

      // plants
      plant(g, 8, back + 8, true);
      plant(g, 8, H - 8, false);
      plant(g, 17 * T + 8, H - 8, false);
      plant(g, W + 32, H - 8, true);

      // desks, computers and chairs
      for (const d of r.desks) {
        const x = d.tx * T;
        const z = d.ty * T;
        box(g, '#4f3c2a', x + 2, 0, z, x + 4, 11, z + 2);
        box(g, '#4f3c2a', x + 28, 0, z, x + 30, 11, z + 2);
        box(g, '#4f3c2a', x + 2, 0, z + 9, x + 4, 11, z + 11);
        box(g, '#4f3c2a', x + 28, 0, z + 9, x + 30, 11, z + 11);
        box(g, ['#8b6a4a', '#8b6a4a', '#a47f5b', '#6c5037', '#6c5037', '#8b6a4a'].map(mat), x, 11, z - 2, x + 32, 13, z + 12);
        box(g, '#3a3e48', x + 11, 13, z - 1, x + 21, 13.6, z + 3);
        box(g, '#23262e', x + 14, 13, z, x + 18, 16, z + 2);
        box(g, '#23262e', x + 6, 15, z - 0.5, x + 26, 29, z + 1.5);
        box(g, '#d6d9e0', x + 10, 13, z + 8, x + 22, 13.8, z + 11);
        box(g, '#d6d9e0', x + 24, 13, z + 8, x + 26, 14, z + 11);
        const seed = d.owner?.seed || 0;
        if (seed & 1) box(g, ['#f3f4f6', '#f3f4f6', '#6b4f3a', '#f3f4f6', '#f3f4f6', '#f3f4f6'].map(mat), x + 2, 13, z + 1, x + 6, 17, z + 5);
        if (seed & 2) box(g, '#fef3c7', x + 26, 13, z + 1, x + 31, 13.5, z + 7);
        const screenCanvas = canvasOf(18, 11);
        const screenTex = pixelTexture(screenCanvas);
        const screenMat = new THREE.MeshBasicMaterial({ map: screenTex });
        const screen = new THREE.Mesh(gl.plane, screenMat);
        screen.scale.set(18, 11, 1);
        screen.position.set(x + 16, 22.5, z + 1.55);
        g.add(screen);
        gl.disposables.push(screenTex, screenMat);
        gl.screens.push({ d, canvas: screenCanvas, tex: screenTex, key: '' });

        const cxs = d.seatX;
        const czs = d.seatY;
        box(g, '#2a2d35', cxs - 5, 0, czs - 5, cxs + 5, 1, czs - 3);
        box(g, '#2a2d35', cxs - 1, 1, czs - 5, cxs + 1, 6, czs - 3);
        box(g, '#353a46', cxs - 6, 6, czs - 9, cxs + 6, 8, czs + 1);
        box(g, '#3c4250', cxs - 6, 8, czs + 1, cxs + 6, 14, czs + 3);
        box(g, '#4b5263', cxs - 5, 12, czs + 0.8, cxs + 5, 13.5, czs + 1.2);
      }
    }

    function buildGround() {
      const c = canvasOf(32, 32);
      const ctx = c.getContext('2d');
      for (const [x, y] of [
        [0, 0],
        [16, 0],
        [0, 16],
        [16, 16],
      ]) {
        px(ctx, (x + y) / T % 2 ? '#c9c5bd' : '#d1cdc5', x, y, T, T);
        px(ctx, '#bdb9b1', x, y, T, 1);
        px(ctx, '#bdb9b1', x, y, 1, T);
      }
      const pad = 40 * T;
      const w = worldW + pad * 2;
      const h = worldH + pad * 2;
      const tex = pixelTexture(c, true);
      tex.repeat.set(w / 32, h / 32);
      const m = new THREE.MeshLambertMaterial({ map: tex });
      const ground = new THREE.Mesh(gl.plane, m);
      ground.rotation.x = -Math.PI / 2;
      ground.scale.set(w, h, 1);
      ground.position.set(worldW / 2, 0, worldH / 2);
      gl.world.add(ground);
      gl.disposables.push(tex, m);
    }

    function buildScene() {
      if (!gl) return;
      disposeWorld();
      buildGround();
      for (const r of rooms) buildRoom(r);
      gl.lightAt = 0;
      needDraw = true;
    }

    // The computer screen of a desk, as in the room art: code while working, yellow blink while
    // calling, a screensaver otherwise and off when the owner is away.
    function screenKey(p, now) {
      const atDesk = p.visible && p.atSeat && !p.cur;
      if (!p.visible) return 'off';
      if (atDesk && p.status === 'working') return `w${Math.floor(now * 5 + (p.seed % 11))}`;
      if (atDesk && p.status === 'calling') return `c${Math.floor(now * 2.5) % 2}`;
      const k = now * 0.6 + (p.seed % 13);
      return `s${Math.floor(Math.abs(((k * 7) % 30) - 15))},${Math.floor(Math.abs(((k * 4) % 16) - 8))}`;
    }

    function paintScreen(ctx, p, key) {
      const sw = 18;
      const sh = 11;
      if (key === 'off') {
        px(ctx, '#0b0d12', 0, 0, sw, sh);
        px(ctx, '#7f1d1d', sw - 2, sh - 2, 1, 1);
      } else if (key[0] === 'w') {
        px(ctx, '#141c30', 0, 0, sw, sh);
        const shift = Number(key.slice(1));
        for (let i = 0; i < 5; i++) {
          const h = hash(`${p.id}:${shift + i}`);
          const indent = (h & 3) * 2;
          const w = 3 + ((h >> 3) % 10);
          px(ctx, CODE_COLORS[(h >> 7) % CODE_COLORS.length], 1 + indent, 1 + i * 2, Math.min(w, sw - 2 - indent), 1);
        }
      } else if (key[0] === 'c') {
        const on = key === 'c0';
        px(ctx, on ? '#facc15' : '#3b3413', 0, 0, sw, sh);
        px(ctx, on ? '#3b3413' : '#facc15', 8, 2, 2, 5);
        px(ctx, on ? '#3b3413' : '#facc15', 8, 8, 2, 1);
      } else {
        const [bx, by] = key.slice(1).split(',').map(Number);
        px(ctx, '#1b2f4d', 0, 0, sw, sh);
        px(ctx, '#60a5fa', clamp(bx, 0, sw - 2), clamp(by, 0, sh - 2), 2, 2);
      }
    }

    // Light and windows follow the time of day (the room art's sky); checked once a minute.
    function updateDaylight() {
      const night = skyColor()[2];
      gl.night = !!night;
      gl.hemi.color.set(night ? '#aab4e6' : '#ffffff');
      gl.hemi.intensity = night ? 1.35 : 2;
      gl.sun.color.set(night ? '#8090d0' : '#fff6e8');
      gl.sun.intensity = night ? 0.7 : 1.6;
      for (const b of gl.backWalls) {
        paintBackWall(b.r, b.canvas);
        b.tex.needsUpdate = true;
      }
    }

    // ---------- people ----------
    // Each person is one skinned mesh dressed from the avatar kit (avatars/, see its README.md).
    // The kit is made in units of 10 world units, looks at +z and its clips have the pose names.
    const KIT_SCALE = 10;
    const ANGLES = { up: Math.PI, down: 0, left: -Math.PI / 2, right: Math.PI / 2 };
    const SEATED_CLIPS = { raise_hand: 'raise_hand_seated', drink: 'drink_seated' };
    // Where a seated person goes from their spot: [forward, up]. The sofa seat is higher than a chair's.
    const CHAIR = [7.5, 0];
    const SOFA = [4, 1];
    const SIT_UP = 2.6; // how far the sitting clips raise the body

    let kit = null; // the avatar kit, while the map is open

    function personGl(p) {
      if (p.gl) return p.gl;
      const avatar = kit.avatar(p.app);
      avatar.object.scale.setScalar(KIT_SCALE);
      const shadow = new THREE.Mesh(gl.disc, new THREE.MeshBasicMaterial({ color: '#000000', transparent: true, opacity: 0.22, depthWrite: false }));
      const ring = new THREE.Mesh(gl.ring, new THREE.MeshBasicMaterial({ color: '#fde047', transparent: true, opacity: 0.9, depthWrite: false }));
      shadow.renderOrder = 1;
      ring.renderOrder = 1;
      gl.crowd.add(avatar.object, shadow, ring);
      p.gl = { avatar, shadow, ring, top: 0, at: 0, turn: null, sit: p.seated ? 1 : 0, seat: CHAIR };
      return p.gl;
    }

    // Puts the person where the simulation says, easing turns and sitting down, and moves the clip.
    function placePerson(p, now) {
      const show = p.visible && !!p.room;
      if (!show && !p.gl) return;
      const g = personGl(p);
      const { object } = g.avatar;
      object.visible = show;
      g.shadow.visible = show;
      g.ring.visible = show && (p === selected || p === hovered);
      if (!show) {
        g.at = 0;
        return;
      }
      const dt = g.at ? Math.min(0.1, now - g.at) : 0;
      const k = g.at ? 1 - Math.exp(-14 * dt) : 1;
      const clip = (p.seated && SEATED_CLIPS[p.pose]) || p.pose;
      g.avatar.play(clip, g.at ? {} : { fade: 0, at: (p.seed % 97) / 97 });
      g.avatar.update(dt);
      g.avatar.tint(gl.night ? 0.78 : 1);
      g.avatar.fade(p.alpha);
      g.at = now;

      const heading = p.pose === 'walk' && p.heading !== undefined ? p.heading : ANGLES[p.dir];
      g.turn = g.turn === null ? heading : g.turn + angleTo(g.turn, heading) * k;
      if (p.seated) g.seat = p.cur?.type === 'sofa' ? SOFA : CHAIR;
      g.sit += ((p.seated ? 1 : 0) - g.sit) * k;
      if (Math.abs(g.sit - (p.seated ? 1 : 0)) < 0.01) g.sit = p.seated ? 1 : 0;
      else busy = true; // keep drawing every frame until they are seated or up
      const seatDir = g.seat === SOFA ? 1 : -1; // sofas look at the camera's start side, desks away from it
      const wx = p.room.ox + p.x;
      const wz = p.room.oy + p.y + g.seat[0] * seatDir * g.sit;
      object.position.set(wx, g.seat[1] * g.sit, wz);
      object.rotation.y = g.turn;
      g.top = g.avatar.height * KIT_SCALE + (g.seat[1] + SIT_UP) * g.sit;
      g.shadow.position.set(wx, 0.2, wz);
      g.shadow.scale.set(7, 1, 5.5);
      g.shadow.material.opacity = 0.2 * p.alpha * (1 - g.sit);
      g.ring.position.set(wx, 0.3, wz);
      g.ring.scale.set(10, 1, 10);
      g.ring.material.color.set(p === selected ? '#fde047' : '#ffffff');
      g.ring.material.opacity = (p === selected ? 0.95 : 0.7) * p.alpha;
    }

    // ---------- overlay (room names, people names, balloons) ----------
    function drawBubble(c, kind, now) {
      const y = Math.round(Math.sin(now * 6) * 1.2);
      px(c, '#1f2330', -6, y - 10, 13, 11);
      px(c, '#ffffff', -5, y - 9, 11, 9);
      px(c, '#ffffff', -1, y - 1, 3, 2);
      px(c, '#1f2330', -1, y + 1, 3, 1);
      if (kind === '!') {
        px(c, '#dc2626', 0, y - 8, 2, 4);
        px(c, '#dc2626', 0, y - 3, 2, 1);
      } else if (kind === 'stuck') {
        // Stuck: a yellow balloon with a dark "!".
        px(c, '#facc15', -5, y - 9, 11, 9);
        px(c, '#facc15', -1, y - 1, 3, 2);
        px(c, '#78350f', 0, y - 8, 2, 4);
        px(c, '#78350f', 0, y - 3, 2, 1);
      } else {
        const k = Math.floor(now * 3) % 4;
        for (let i = 0; i < 3; i++) px(c, i < k ? '#374151' : '#c7cbd3', -3 + i * 3, y - 5, 2, 2);
      }
    }

    // ---------- camera and canvas ----------
    let el = {};
    let ctx = null;
    let dpr = 1;
    let vw = 0;
    let vh = 0;
    // Orbit camera: it looks at (x, 0, z) from dist away, turned by yaw around the vertical and
    // raised by pitch over the floor. yaw 0 looks at the rooms from the front, like the 2D map.
    const cam = { x: 0, z: 0, yaw: 0, pitch: PITCH_START, dist: 1000 };
    let target = null; // a camera the view glides to (any of the keys of cam)
    let follow = null;
    let hovered = null;
    let selected = null;
    let last = 0;
    let raf = 0;
    let isOpen = false;
    let dirty = true;
    let lastSync = 0;
    let lastDraw = 0;
    let needDraw = true;
    let busy = false; // someone walks or fades: draw every frame
    let drag = null;
    const tanHalf = Math.tan((FOV * Math.PI) / 360);

    // Screen px per world unit at the point the camera looks at.
    const scaleOf = (dist) => vh / (2 * dist * tanHalf);
    const distOf = (s) => vh / (2 * s * tanHalf);
    const scale = () => scaleOf(cam.dist);

    function resize() {
      dpr = Math.min(2, window.devicePixelRatio || 1);
      vw = el.canvas.clientWidth;
      vh = el.canvas.clientHeight;
      el.canvas.width = Math.round(vw * dpr);
      el.canvas.height = Math.round(vh * dpr);
      if (gl) {
        gl.renderer.setPixelRatio(dpr);
        gl.renderer.setSize(vw, vh, false);
      }
      needDraw = true;
    }

    // A camera that shows the rectangle (x, z, w, d) of the floor, from the current angle.
    function fitRect(x, z, w, d, pad = 1.08, topPad = 56) {
      const yaw = target?.yaw ?? cam.yaw;
      const pitch = target?.pitch ?? cam.pitch;
      const cx = x + w / 2;
      const cz = z + d / 2;
      let across = 0;
      let deep = 0;
      for (const [px2, pz] of [
        [x, z],
        [x + w, z],
        [x, z + d],
        [x + w, z + d],
      ]) {
        const dx = px2 - cx;
        const dz = pz - cz;
        across = Math.max(across, Math.abs(dx * Math.cos(yaw) - dz * Math.sin(yaw)));
        deep = Math.max(deep, Math.abs(-dx * Math.sin(yaw) - dz * Math.cos(yaw)));
      }
      const tall = 2 * deep * Math.sin(pitch) + WALL_H * Math.cos(pitch);
      const s = clamp(Math.min(vw / (2 * across * pad), Math.max(60, vh - topPad) / (tall * pad)), 0.2, SCALE_MAX);
      // Leave room for the top bar: the middle of the rectangle sits a bit lower on the screen.
      const back = topPad / 2 / s / Math.sin(pitch);
      return { x: cx - Math.sin(yaw) * back, z: cz - Math.cos(yaw) * back, dist: distOf(s) };
    }
    // Every room, from the back walls (the labels stand over them) to the front walls.
    function fitAll() {
      if (!rooms.length) return fitRect(0, 0, worldW, worldH, 1.02);
      const x0 = Math.min(...rooms.map((r) => r.ox)) - 16;
      const x1 = Math.max(...rooms.map((r) => r.ox + r.W * T)) + 48;
      const z0 = Math.min(...rooms.map((r) => r.oy)) + T;
      const z1 = Math.max(...rooms.map((r) => r.oy + r.H * T)) + 16;
      return fitRect(x0, z0, x1 - x0, z1 - z0, 1.04);
    }
    const fitRoom = (r) => fitRect(r.ox - 8, r.oy, r.W * T + 16, r.H * T + 8, 1.05);
    const maxDist = () => Math.max(fitAll().dist / 0.7, distOf(0.2));

    function placeCamera() {
      const c = gl.camera;
      const flat = Math.cos(cam.pitch) * cam.dist;
      c.position.set(cam.x + Math.sin(cam.yaw) * flat, Math.sin(cam.pitch) * cam.dist, cam.z + Math.cos(cam.yaw) * flat);
      c.near = Math.max(1, cam.dist * 0.05);
      c.far = cam.dist * 3 + (worldW + worldH) * 2;
      c.aspect = vw / Math.max(1, vh);
      c.lookAt(cam.x, 0, cam.z);
      c.updateProjectionMatrix();
      c.updateMatrixWorld();
    }

    // The point of the floor under a screen point (null above the horizon).
    function groundAt(sx, sy) {
      placeCamera();
      gl.raycaster.setFromCamera(new THREE.Vector2((sx / vw) * 2 - 1, -(sy / vh) * 2 + 1), gl.camera);
      const { origin, direction } = gl.raycaster.ray;
      if (direction.y > -1e-4) return null;
      const k = -origin.y / direction.y;
      return { x: origin.x + direction.x * k, z: origin.z + direction.z * k };
    }

    // A world point on the screen: { x, y, k (px per world unit there), behind }.
    function project(x, y, z) {
      const c = gl.camera;
      const v = new THREE.Vector3(x, y, z);
      const depth = v.clone().sub(c.position).dot(c.getWorldDirection(new THREE.Vector3()));
      v.project(c);
      return { x: ((v.x + 1) / 2) * vw, y: ((1 - v.y) / 2) * vh, k: vh / (2 * Math.max(1, depth) * tanHalf), behind: depth <= 0 || v.z > 1 };
    }

    // Walls between the camera and their room go down to a low rim, so nobody hides behind them.
    function cutaway() {
      const cx = Math.sin(cam.yaw);
      const cz = Math.cos(cam.yaw);
      for (const w of gl.walls) {
        const facing = w.nx * cx + w.nz * cz > 0.3;
        if (facing === !w.standing) continue;
        w.standing = !facing;
        if (w.y0 > 0) {
          w.mesh.visible = w.standing;
          continue;
        }
        const h = w.standing ? WALL_H : 5;
        w.mesh.scale.y = h;
        w.mesh.position.y = h / 2;
        w.mesh.material = w.standing ? w.full : w.cut;
      }
    }

    function angleTo(from, to) {
      let d = (to - from) % (Math.PI * 2);
      if (d > Math.PI) d -= Math.PI * 2;
      if (d < -Math.PI) d += Math.PI * 2;
      return d;
    }

    function moveCamera(dt) {
      if (follow && follow.visible) {
        target = { x: follow.room.ox + follow.x, z: follow.room.oy + follow.y, dist: Math.min(target?.dist ?? cam.dist, distOf(3.5)), yaw: target?.yaw, pitch: target?.pitch };
      }
      if (!target) return false;
      const k = 1 - Math.pow(0.0015, dt);
      let done = true;
      const ease = (key, close) => {
        if (target[key] === undefined) return;
        const d = key === 'yaw' ? angleTo(cam[key], target[key]) : target[key] - cam[key];
        cam[key] += d * k;
        if (Math.abs(d) > close) done = false;
      };
      ease('x', 0.3);
      ease('z', 0.3);
      ease('dist', 0.5);
      ease('yaw', 0.002);
      ease('pitch', 0.002);
      if (done && !follow) {
        for (const key of ['x', 'z', 'dist', 'pitch']) if (target[key] !== undefined) cam[key] = target[key];
        if (target.yaw !== undefined) cam.yaw += angleTo(cam.yaw, target.yaw);
        target = null;
      }
      return true;
    }

    function frame() {
      raf = 0;
      if (!isOpen || !gl) return;
      const now = performance.now() / 1000;
      const dt = Math.min(0.05, now - last);
      last = now;
      // App events mark it dirty; once a second it reads again anyway (office names etc.).
      if (dirty || now - lastSync > 1) {
        lastSync = now;
        sync();
      }
      if (vw !== el.canvas.clientWidth || vh !== el.canvas.clientHeight) resize();
      for (const p of people.values()) {
        if (!p.room) continue;
        update(p, now, dt);
        if (p.visible && (p.cur?.type === 'walk' || p.fade)) busy = true;
      }
      const moving = moveCamera(dt) || !!drag?.moved;
      if (moving || busy || needDraw || now - lastDraw >= 1 / IDLE_FPS) draw(now);
      raf = requestAnimationFrame(frame);
    }

    function draw(now) {
      lastDraw = now;
      needDraw = false;
      if (Date.now() - gl.lightAt > 60000) {
        gl.lightAt = Date.now();
        updateDaylight();
      }
      placeCamera();
      cutaway();
      for (const s of gl.screens) {
        const p = s.d.owner;
        if (!p) continue;
        const key = screenKey(p, now);
        if (key === s.key) continue;
        s.key = key;
        paintScreen(s.canvas.getContext('2d'), p, key);
        s.tex.needsUpdate = true;
      }
      busy = false;
      for (const p of people.values()) {
        placePerson(p, now);
        if (p.visible && (p.cur?.type === 'walk' || p.fade)) busy = true;
      }
      gl.renderer.render(gl.scene, gl.camera);
      drawOverlay(now);
    }

    function drawOverlay(now) {
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.clearRect(0, 0, el.canvas.width, el.canvas.height);
      ctx.imageSmoothingEnabled = false;
      for (const p of people.values()) {
        if (!p.visible || !p.gl || !(p.bubble || p.stuck)) continue;
        const at = p.gl.avatar.object.position;
        const s = project(at.x, p.gl.top + 3, at.z);
        if (s.behind) continue;
        const z = Math.max(1, s.k);
        ctx.setTransform(z * dpr, 0, 0, z * dpr, (s.x + 7 * z) * dpr, s.y * dpr);
        drawBubble(ctx, p.stuck && p.bubble !== '!' ? 'stuck' : p.bubble, now);
      }
      drawLabels(now);
    }

    function drawLabels(now) {
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.textBaseline = 'middle';
      const fs = clamp(scale() * 9, 11, 20);
      for (const r of rooms) {
        // Over the far side of the room, as the camera sees it.
        let top = null;
        let sumX = 0;
        let n = 0;
        for (const [x, z] of [
          [r.ox, r.oy + 3 * T],
          [r.ox + r.W * T, r.oy + 3 * T],
          [r.ox, r.oy + r.H * T],
          [r.ox + r.W * T, r.oy + r.H * T],
        ]) {
          const s = project(x, WALL_H + 6, z);
          if (s.behind) continue;
          sumX += s.x;
          n++;
          if (!top || s.y < top.y) top = s;
        }
        if (!top) continue;
        const present = r.agents.filter((a) => a.status !== 'away').length;
        const calling = r.agents.some((a) => a.visible && a.status === 'calling');
        const sub = t('map.inOffice', { n: present, total: r.agents.length });
        ctx.font = `650 ${fs}px system-ui, -apple-system, sans-serif`;
        const tw = ctx.measureText(r.name).width;
        ctx.font = `500 ${fs * 0.72}px system-ui, -apple-system, sans-serif`;
        const sw = ctx.measureText(sub).width;
        const w = tw + sw + fs * 2.4 + (calling ? fs * 0.9 : 0);
        const h = fs * 1.7;
        const x = sumX / n - w / 2;
        const y = top.y;
        ctx.fillStyle = 'rgba(23, 26, 34, 0.82)';
        roundRect(x, y - h - 4, w, h, 6);
        ctx.fill();
        ctx.fillStyle = r.theme.wall;
        ctx.fillRect(x + fs * 0.5, y - h / 2 - 4 - fs * 0.3, fs * 0.6, fs * 0.6);
        ctx.font = `650 ${fs}px system-ui, -apple-system, sans-serif`;
        ctx.fillStyle = '#eef0f5';
        ctx.fillText(r.name, x + fs * 1.4, y - h / 2 - 4);
        ctx.font = `500 ${fs * 0.72}px system-ui, -apple-system, sans-serif`;
        ctx.fillStyle = '#9aa1b2';
        ctx.fillText(sub, x + fs * 1.4 + tw + fs * 0.5, y - h / 2 - 4);
        if (calling) {
          ctx.fillStyle = `rgba(250, 204, 21, ${0.6 + 0.4 * Math.sin(now * 6)})`;
          ctx.beginPath();
          ctx.arc(x + tw + sw + fs * 2.4 + fs * 0.25, y - h / 2 - 4, fs * 0.28, 0, Math.PI * 2);
          ctx.fill();
        }
      }
      // Names under the people when the zoom allows it, or on hover.
      const showAll = scale() >= 2.6;
      ctx.font = `600 ${clamp(scale() * 3.2, 10, 13)}px system-ui, -apple-system, sans-serif`;
      ctx.textAlign = 'center';
      for (const p of people.values()) {
        if (!p.visible || !p.room) continue;
        if (!showAll && p !== hovered && p !== selected) continue;
        const s = project(p.room.ox + p.x, 0, p.room.oy + p.y + 6);
        if (s.behind) continue;
        const w = ctx.measureText(p.name).width + 12;
        ctx.globalAlpha = p.alpha;
        ctx.fillStyle = 'rgba(17, 19, 26, 0.78)';
        roundRect(s.x - w / 2, s.y, w, 16, 8);
        ctx.fill();
        ctx.fillStyle = STATUS_COLORS[p.status];
        ctx.fillRect(s.x - w / 2 + 4, s.y + 7, 3, 3);
        ctx.fillStyle = '#f1f3f8';
        ctx.fillText(p.name, s.x + 2, s.y + 8);
        ctx.globalAlpha = 1;
      }
      ctx.textAlign = 'left';
    }

    function roundRect(x, y, w, h, r) {
      ctx.beginPath();
      ctx.moveTo(x + r, y);
      ctx.arcTo(x + w, y, x + w, y + h, r);
      ctx.arcTo(x + w, y + h, x, y + h, r);
      ctx.arcTo(x, y + h, x, y, r);
      ctx.arcTo(x, y, x + w, y, r);
      ctx.closePath();
    }

    // ---------- input ----------
    // Mouse position relative to the canvas (it doesnt fill the window).
    function local(e) {
      const b = el.canvas.getBoundingClientRect();
      return { x: e.clientX - b.left, y: e.clientY - b.top };
    }

    // The person under a screen point: the ray against a ball (head) and a capsule (body).
    function personAt(sx, sy) {
      if (!gl) return null;
      placeCamera();
      gl.raycaster.setFromCamera(new THREE.Vector2((sx / vw) * 2 - 1, -(sy / vh) * 2 + 1), gl.camera);
      const { ray } = gl.raycaster;
      const low = new THREE.Vector3();
      const high = new THREE.Vector3();
      let best = null;
      let near = Infinity;
      for (const p of people.values()) {
        if (!p.gl?.avatar.object.visible) continue;
        const at = p.gl.avatar.object.position;
        const up = SIT_UP * p.gl.sit;
        low.set(at.x, at.y + up + 4, at.z);
        high.set(at.x, at.y + up + 11, at.z);
        let hit = ray.distanceSqToSegment(low, high) < 6 * 6;
        high.y = at.y + up + 19;
        hit ||= ray.distanceSqToPoint(high) < 8 * 8;
        const dist = high.distanceToSquared(ray.origin);
        if (hit && dist < near) {
          near = dist;
          best = p;
        }
      }
      return best;
    }

    function roomAt(sx, sy) {
      const g = groundAt(sx, sy);
      if (!g) return null;
      return rooms.find((r) => g.x >= r.ox && g.x <= r.ox + r.W * T && g.z >= r.oy && g.z <= r.oy + r.H * T + WALL_T);
    }

    function stopFollowing() {
      target = null;
      if (follow) {
        follow = null;
        updateFollowBtn();
      }
    }

    // Q and E turn a quarter around the point the camera looks at.
    function turn(dir) {
      const from = target?.yaw ?? cam.yaw;
      const q = Math.PI / 2;
      const snapped = Math.round(from / q) * q;
      // On a quarter already: the next one. In between (after a drag): the nearest that way.
      let yaw;
      if (Math.abs(snapped - from) < 0.05) yaw = snapped + dir * q;
      else yaw = (dir > 0 ? Math.ceil(from / q) : Math.floor(from / q)) * q;
      target = { ...(target || {}), yaw };
    }

    function zoomBy(f) {
      const dist = clamp((target?.dist ?? cam.dist) / f, distOf(SCALE_MAX), maxDist());
      target = { ...(target || {}), dist };
    }

    function bindCanvas() {
      const canvas = el.canvas;
      canvas.addEventListener('contextmenu', (e) => e.preventDefault());
      canvas.addEventListener('pointerdown', (e) => {
        if (!gl) return;
        const m = local(e);
        const rotate = e.button === 2 || (e.button === 0 && e.shiftKey);
        if (!rotate && e.button !== 0) return;
        drag = { x: m.x, y: m.y, rotate, moved: false, g0: rotate ? null : groundAt(m.x, m.y), yaw: cam.yaw, pitch: cam.pitch };
        canvas.setPointerCapture(e.pointerId);
      });
      canvas.addEventListener('pointermove', (e) => {
        if (!gl) return;
        const m = local(e);
        if (drag) {
          const dx = m.x - drag.x;
          const dy = m.y - drag.y;
          if (!drag.moved && Math.hypot(dx, dy) > 4) {
            drag.moved = true;
            canvas.classList.add(drag.rotate ? 'rotating' : 'dragging');
            stopFollowing();
          }
          if (!drag.moved) return;
          if (drag.rotate) {
            cam.yaw = drag.yaw - dx * 0.008;
            cam.pitch = clamp(drag.pitch + dy * 0.005, PITCH_MIN, PITCH_MAX);
          } else if (drag.g0) {
            const g = groundAt(m.x, m.y);
            if (g) {
              cam.x += drag.g0.x - g.x;
              cam.z += drag.g0.z - g.z;
            }
          }
          needDraw = true;
          return;
        }
        const p = personAt(m.x, m.y);
        if (p !== hovered) {
          hovered = p;
          needDraw = true;
        }
        canvas.classList.toggle('pointing', !!hovered);
      });
      canvas.addEventListener('pointerleave', () => {
        hovered = null;
        needDraw = true;
      });
      canvas.addEventListener('pointerup', (e) => {
        canvas.classList.remove('dragging', 'rotating');
        if (drag && !drag.moved && !drag.rotate) {
          const m = local(e);
          const p = personAt(m.x, m.y);
          if (p) select(p);
          else {
            const r = roomAt(m.x, m.y);
            if (r && cam.dist > fitRoom(r).dist * 1.25) target = fitRoom(r);
            else select(null);
          }
        }
        drag = null;
      });
      canvas.addEventListener('dblclick', (e) => {
        const m = local(e);
        const p = personAt(m.x, m.y);
        if (p) return opts.onOpen(p.id);
        const g = groundAt(m.x, m.y);
        if (g) target = { x: g.x, z: g.z, dist: clamp(cam.dist / 2, distOf(SCALE_MAX), maxDist()) };
      });
      canvas.addEventListener(
        'wheel',
        (e) => {
          e.preventDefault();
          if (!gl) return;
          if (target) {
            for (const key of ['x', 'z', 'dist']) if (target[key] !== undefined) cam[key] = target[key];
            target = target.yaw !== undefined || target.pitch !== undefined ? { yaw: target.yaw, pitch: target.pitch } : null;
          }
          if (follow) stopFollowing();
          const m = local(e);
          const before = groundAt(m.x, m.y);
          cam.dist = clamp(cam.dist / Math.exp(-e.deltaY * (e.ctrlKey ? 0.01 : 0.0018)), distOf(SCALE_MAX), maxDist());
          const after = groundAt(m.x, m.y);
          if (before && after) {
            cam.x += before.x - after.x;
            cam.z += before.z - after.z;
          }
          needDraw = true;
        },
        { passive: false },
      );
      el.root.addEventListener('keydown', (e) => {
        if (e.target.closest('button') && (e.key === 'Enter' || e.key === ' ')) return;
        if (e.metaKey || e.ctrlKey || e.altKey || e.target.closest('.om-look')) return;
        const key = e.key.toLowerCase();
        if (key === '0') goAll();
        else if (key === '+' || key === '=') zoomBy(1.5);
        else if (key === '-') zoomBy(1 / 1.5);
        else if (key === 'q') turn(-1);
        else if (key === 'e') turn(1);
        else return;
        e.preventDefault();
        e.stopPropagation();
      });
    }

    // ---------- card and bar ----------
    function select(p) {
      selected = p;
      needDraw = true;
      if (p) opts.onSelect?.(); // the card takes the place of the look panel
      if (!p) {
        el.card.hidden = true;
        follow = null;
        updateFollowBtn();
        return;
      }
      el.card.hidden = false;
      el.answerMsg.hidden = true;
      refreshCard();
      updateFollowBtn();
    }

    function refreshCard() {
      if (!selected) return;
      const p = selected;
      const look = p.look;
      if (el.bust.dataset.look !== `${p.id}|${look}`) {
        el.bust.dataset.look = `${p.id}|${look}`;
        el.bust.src = Av.bustCanvas(p.app, 3).toDataURL();
      }
      el.name.textContent = p.name;
      el.prof.textContent = p.profession || t('map.noProfession');
      el.office.textContent = p.room?.name || '';
      el.dot.style.background = STATUS_COLORS[p.status];
      el.status.textContent = t(`map.status.${p.status}`);
      // Working or calling: the app's real sentence. Free: what the animation is doing.
      let doing;
      if (p.status === 'away') doing = t('map.notIn');
      else if (p.status === 'idle') doing = p.doing || p.live;
      else doing = p.live || p.doing;
      el.doing.textContent = doing || '';
      el.approve.hidden = !p.approval;
      el.stuck.hidden = !p.stuck;
      el.stuck.textContent = p.stuck ? `⚠️ ${ext.appT(`stuck.title.${p.stuck}`)}` : '';
    }

    function updateFollowBtn() {
      const on = !!follow && follow === selected;
      el.follow.classList.toggle('on', on);
      el.follow.textContent = t(on ? 'map.following' : 'map.follow');
    }

    function updateNone(text) {
      el.none.textContent = text || t('map.none');
      el.none.hidden = !text && rooms.length > 0;
    }

    function goAll() {
      follow = null;
      target = fitAll();
      updateFollowBtn();
    }

    function refreshUi() {
      const counts = { working: 0, idle: 0, calling: 0, away: 0 };
      for (const p of people.values()) counts[p.status]++;
      el.legend.textContent = '';
      for (const k of STATUS_ORDER) {
        const span = document.createElement('span');
        const dot = document.createElement('span');
        dot.className = 'om-dot';
        dot.style.background = STATUS_COLORS[k];
        const b = document.createElement('b');
        b.textContent = counts[k];
        span.append(dot, document.createTextNode(`${t(`map.status.${k}`)} `), b);
        el.legend.appendChild(span);
      }
      refreshCard();
    }

    // ---------- API ----------
    function init(o) {
      opts = o;
      THREE = o.THREE;
      kit = o.kit;
      const root = o.root;
      el = {
        root,
        canvas: root.querySelector('.om-canvas'),
        legend: root.querySelector('.om-legend'),
        none: root.querySelector('.om-none'),
        card: root.querySelector('.om-card'),
        bust: root.querySelector('.om-bust img'),
        name: root.querySelector('.om-name'),
        prof: root.querySelector('.om-prof'),
        office: root.querySelector('.om-office'),
        dot: root.querySelector('.om-status-dot'),
        status: root.querySelector('.om-status'),
        doing: root.querySelector('.om-doing'),
        follow: root.querySelector('.om-follow'),
        approve: root.querySelector('.om-approve'),
        allow: root.querySelector('.om-allow'),
        deny: root.querySelector('.om-deny'),
        answerMsg: root.querySelector('.om-answer-msg'),
        stuck: root.querySelector('.om-stuck'),
      };
      ctx = el.canvas.getContext('2d');
      bindCanvas();
      root.querySelector('.om-fit').addEventListener('click', goAll);
      root.querySelector('.om-card-close').addEventListener('click', () => select(null));
      root.querySelector('.om-open').addEventListener('click', () => selected && opts.onOpen(selected.id));
      // Approval request: answer it right there, without opening the conversation.
      const answer = async (allow) => {
        if (!selected || !opts.onAnswer) return;
        el.allow.disabled = el.deny.disabled = true;
        const error = await opts.onAnswer(selected.id, allow);
        if (!isOpen) return; // the map closed meanwhile
        el.allow.disabled = el.deny.disabled = false;
        el.answerMsg.textContent = error || (allow ? '' : ext.appT('approve.denied'));
        el.answerMsg.hidden = !el.answerMsg.textContent;
      };
      el.allow.addEventListener('click', () => answer(true));
      el.deny.addEventListener('click', () => answer(false));
      el.follow.addEventListener('click', () => {
        if (!selected) return;
        if (follow === selected) {
          follow = null;
          target = null;
        } else if (selected.visible) follow = selected;
        updateFollowBtn();
      });
    }

    // focusKey: office to center on (the camera leaves the overview and gets to it).
    function open(focusKey) {
      if (isOpen) return focusRoom(focusKey);
      if (!opts) return; // closed: render() builds the screen (init) before opening it
      try {
        createGl(el.root);
      } catch (err) {
        console.warn('[office-map] WebGL', err);
        updateNone(t('map.noGl'));
        return;
      }
      isOpen = true;
      el.root.classList.remove('hidden');
      resize();
      dirty = true;
      cam.yaw = 0;
      cam.pitch = PITCH_START;
      sync();
      Object.assign(cam, fitAll());
      focusRoom(focusKey);
      updateFollowBtn();
      last = performance.now() / 1000;
      el.canvas.focus();
      opts.onToggle?.(true);
      if (!raf) raf = requestAnimationFrame(frame);
    }

    function focusRoom(key) {
      const r = key && rooms.find((x) => x.key === key);
      if (!r) return;
      follow = null;
      target = fitRoom(r);
      updateFollowBtn();
    }

    // Clicking the employee on the list: the camera glides to them. Out of the office (not on
    // the map), it goes to their room.
    function focusPerson(id) {
      if (!isOpen) return;
      const p = people.get(id);
      if (!p?.room) return;
      follow = null;
      target = p.visible ? { x: p.room.ox + p.x, z: p.room.oy + p.y, dist: Math.min(cam.dist, distOf(3.5)) } : fitRoom(p.room);
      updateFollowBtn();
    }

    // Closing frees everything: no frame is scheduled, the WebGL context and the scene go, the
    // overlay canvas gives back its pixels, and the people's state is dropped (the next open
    // seats everyone again). Nothing of the map runs or stays in memory while it is closed.
    function close() {
      if (raf) cancelAnimationFrame(raf);
      raf = 0;
      disposeGl();
      for (const p of people.values()) dropPersonGl(p);
      people.clear();
      rooms = [];
      layoutSig = '';
      hovered = null;
      selected = null;
      follow = null;
      target = null;
      drag = null;
      const was = isOpen;
      isOpen = false;
      if (el.canvas) el.canvas.width = el.canvas.height = 0;
      el = {};
      ctx = null;
      const o = opts;
      opts = null;
      THREE = null; // let the library go (the screen loads it again)
      kit = null;
      if (was) o?.onToggle?.(false);
    }

    // The app says something changed (status, look, office): read it again on the next frame.
    function refresh() {
      dirty = true;
    }

    // Fixed texts of the screen, when the language changes.
    function relabel() {
      if (!opts) return;
      updateFollowBtn();
      for (const p of people.values()) if (p.atSeat && !p.cur) applyPose(p, basePose(p));
      if (isOpen) refreshUi();
    }

    // Esc on the screen: closes the card first (true = handled, the screen stays open).
    function escape() {
      if (!selected) return false;
      select(null);
      return true;
    }

    return { init, open, close, focusPerson, refresh, relabel, escape, unselect: () => select(null), isOpen: () => isOpen };
  })();

  // ---------- three.js ----------
  // vendor/three.min.js is three.js built as a plain script (see vendor/README.md): the page
  // cannot import packages, so it loads next to renderer.js and sets window.MiniOfficeThree.
  let threeLoad = null;
  // Takes three.js out of the page (the map screen left): the script and its global go, so the
  // library itself can be freed. The next open loads it again.
  function unloadThree() {
    threeLoad = null;
    document.querySelector('script[data-office-map]')?.remove();
    // The bundle declares it with var, which delete cannot remove: clear it instead.
    window.MiniOfficeThree = undefined;
    window.__THREE__ = undefined;
  }
  function loadThree() {
    if (window.MiniOfficeThree) return Promise.resolve(window.MiniOfficeThree);
    threeLoad ||= new Promise((resolve, reject) => {
      const script = document.createElement('script');
      script.src = new URL('vendor/three.min.js', SCRIPT_SRC).href;
      script.dataset.officeMap = '';
      script.onload = () => (window.MiniOfficeThree ? resolve(window.MiniOfficeThree) : reject(new Error('three.js is empty')));
      script.onerror = () => {
        threeLoad = null;
        script.remove();
        reject(new Error('three.js did not load'));
      };
      document.head.append(script);
    });
    return threeLoad;
  }

  // ---------- Screen ----------

  const t = ext.t;
  let focusKey = null; // office to center on when the screen opens
  let shown = 0; // the screen built last (a repaint builds it again)

  const getRooms = () =>
    ext.offices.list().map((office) => ({
      key: office.cwd,
      name: office.name,
      look: office.look,
      agents: ext.agents.list(office.cwd).map((a) => ({
        id: a.id,
        name: a.name,
        profession: a.profession,
        appearance: a.appearance,
        status: a.status,
        doing: a.doing,
        approval: a.approval,
        stuck: a.stuck,
      })),
    }));

  // The avatar kit: every body, hair and piece of clothing in one .glb, and the code that dresses a
  // person from it. Read again on each open, so nothing of it stays in memory with the map closed.
  async function loadKit(THREE) {
    const url = (file) => new URL(`avatars/${file}`, SCRIPT_SRC).href;
    const [{ createKit }, file] = await Promise.all([import(url('avatar.js')), fetch(url('kit.glb'))]);
    if (!file.ok) throw new Error(`kit.glb: ${file.status}`);
    return createKit(THREE, await new THREE.GLTFLoader().parseAsync(await file.arrayBuffer(), ''));
  }

  function markup() {
    const root = document.createElement('div');
    root.className = 'om-root';
    root.innerHTML = `
      <canvas class="om-canvas" tabindex="0"></canvas>
      <div class="om-bar">
        <span class="om-spacer"></span>
        <button class="om-btn om-look-btn" type="button" aria-expanded="false" hidden></button>
        <button class="om-btn om-fit" type="button"></button>
      </div>
      <div class="om-look" role="group" hidden></div>
      <p class="om-none hint" hidden></p>
      <div class="om-legend"></div>
      <div class="om-card" hidden>
        <button class="om-card-close" type="button">×</button>
        <div class="om-head">
          <div class="om-bust"><img alt="" draggable="false" /></div>
          <div>
            <h3 class="om-name"></h3>
            <div class="om-sub om-prof"></div>
            <div class="om-sub om-office"></div>
          </div>
        </div>
        <div class="om-row"><span class="om-dot om-status-dot"></span><span class="om-status"></span></div>
        <div class="om-doing"></div>
        <div class="om-stuck" hidden></div>
        <div class="om-approve" hidden>
          <span class="om-approve-label"></span>
          <div class="om-approve-buttons">
            <button class="om-btn om-allow" type="button"></button>
            <button class="om-btn om-deny" type="button"></button>
          </div>
          <div class="om-answer-msg hint" hidden></div>
        </div>
        <div class="om-actions">
          <button class="om-btn om-follow" type="button"></button>
          <button class="om-btn om-open" type="button"></button>
        </div>
      </div>`;
    const text = (sel, key) => (root.querySelector(sel).textContent = t(key));
    const appText = (sel, key) => (root.querySelector(sel).textContent = ext.appT(key)); // the app's approval texts
    text('.om-fit', 'map.fit');
    text('.om-none', 'map.none');
    appText('.om-approve-label', 'approve.asking');
    appText('.om-allow', 'approve.allow');
    appText('.om-deny', 'approve.deny');
    text('.om-open', 'map.open');
    root.querySelector('.om-card-close').setAttribute('aria-label', t('map.closeCard'));
    root.querySelector('.om-canvas').setAttribute('aria-label', t('map.title'));
    return root;
  }

  // ---------- The look of a room (walls, floor and sofa) ----------
  // A panel on the map: each click is saved in the app and the room changes right there.
  // Without setLook (an older app) there is no button: the look is in that app's office form.
  let lookPanel = null; // { close, isOpen } of the screen that is open

  function bindLook(root) {
    const btn = root.querySelector('.om-look-btn');
    const panel = root.querySelector('.om-look');
    btn.hidden = typeof ext.offices.setLook !== 'function';
    btn.textContent = t('look.button');
    panel.setAttribute('aria-label', t('look.title'));
    const node = (tag, className, text) => Object.assign(document.createElement(tag), { className, textContent: text || '' });
    const { walls, floors, sofas } = ext.art.room.palette;
    const parts = [
      ['wall', walls.map((w) => `linear-gradient(${w.wall} 55%, ${w.trim} 55%)`)],
      ['floor', floors.map((f) => `repeating-linear-gradient(${f.style === 'tile' ? '45deg' : '0deg'}, ${f.fa} 0 5px, ${f.fb} 5px 10px)`)],
      ['sofa', sofas],
    ];
    let cwd = null;
    let look = {};

    const choose = (key) => {
      cwd = key;
      look = { ...(ext.offices.get(key)?.look || {}) };
      Engine.open(key); // the camera goes to the room
    };
    const save = async (part, value) => {
      if (value === null) delete look[part];
      else look[part] = value;
      for (const b of panel.querySelectorAll(`[data-part="${part}"] button`)) b.setAttribute('aria-checked', String(b.dataset.value === String(value ?? '')));
      const message = panel.querySelector('.om-look-error');
      try {
        await ext.offices.setLook(cwd, { ...look });
        message.hidden = true;
      } catch (err) {
        console.warn('[office-map] look', err);
        message.hidden = false;
      }
    };

    function paint(rooms) {
      const close = node('button', 'om-card-close', '×');
      close.type = 'button';
      close.setAttribute('aria-label', t('map.closeCard'));
      close.addEventListener('click', hide);
      const select = node('select', 'om-look-office');
      select.setAttribute('aria-label', t('look.office'));
      select.append(...rooms.map((r) => new Option(r.name, r.key)));
      select.value = cwd;
      select.addEventListener('change', () => {
        choose(select.value);
        paint(rooms);
        panel.querySelector('.om-look-office').focus();
      });
      const rows = parts.flatMap(([part, colors]) => {
        const label = t(`look.${part}`);
        const box = node('div', 'om-swatches');
        box.dataset.part = part;
        box.setAttribute('role', 'radiogroup');
        box.setAttribute('aria-label', label);
        const swatch = (value, background) => {
          const b = node('button', value === null ? 'om-swatch auto' : 'om-swatch', value === null ? 'A' : '');
          b.type = 'button';
          b.dataset.value = value ?? '';
          b.setAttribute('role', 'radio');
          b.setAttribute('aria-checked', String((look[part] ?? null) === value));
          b.setAttribute('aria-label', value === null ? t('look.auto') : `${label} ${value + 1}`);
          if (value === null) b.title = t('look.auto');
          else b.style.background = background;
          b.addEventListener('click', () => save(part, value));
          return b;
        };
        box.append(swatch(null), ...colors.map((c, i) => swatch(i, c)));
        return [node('div', 'om-sub', label), box];
      });
      const error = node('p', 'om-look-error hint', t('look.error'));
      error.hidden = true;
      panel.replaceChildren(close, node('h3', 'om-name', t('look.title')), select, ...rows, node('p', 'hint', t('look.hint')), error);
    }

    function show() {
      const rooms = getRooms().filter((r) => r.agents.length);
      if (!Engine.isOpen() || !rooms.length) return;
      Engine.unselect();
      const current = ext.offices.current?.();
      choose(rooms.some((r) => r.key === current) ? current : rooms[0].key);
      paint(rooms);
      panel.hidden = false;
      btn.classList.add('on');
      btn.setAttribute('aria-expanded', 'true');
      panel.querySelector('.om-look-office').focus();
    }
    function hide() {
      if (panel.hidden) return;
      panel.hidden = true;
      btn.classList.remove('on');
      btn.setAttribute('aria-expanded', 'false');
      root.querySelector('.om-canvas').focus();
    }
    btn.addEventListener('click', () => (panel.hidden ? show() : hide()));
    lookPanel = { close: hide, isOpen: () => !panel.hidden };
  }

  // Esc closes the look panel first, then the employee's card, then the map.
  function escape() {
    if (!lookPanel?.isOpen()) return Engine.escape();
    lookPanel.close();
    return true;
  }

  ext.view.set({
    title: () => ext.t('map.title'),
    render(body) {
      Engine.close(); // a repaint (language) builds the screen again
      const root = markup();
      body.append(root);
      bindLook(root);
      const id = ++shown;
      const load = async () => {
        const THREE = await loadThree();
        return { THREE, kit: await loadKit(THREE) };
      };
      load().then(
        ({ THREE, kit }) => {
          if (id !== shown || !root.isConnected) {
            if (!ext.view.isOpen()) unloadThree(); // it finished loading after the screen left
            return;
          }
          Engine.init({
            root,
            t,
            THREE,
            kit,
            getRooms,
            onOpen: (agentId) => ext.agents.open(agentId), // the conversation takes the main stage
            onAnswer: (agentId, allow) => ext.agents.answer(agentId, allow),
            onSelect: () => lookPanel?.close(),
          });
          requestAnimationFrame(() => {
            if (id !== shown || !root.isConnected) return;
            Engine.open(focusKey);
            focusKey = null;
          });
        },
        (err) => {
          console.warn('[office-map]', err);
          const none = root.querySelector('.om-none');
          none.textContent = t('map.noLoad');
          none.hidden = false;
        },
      );
    },
    keep: () => Engine.isOpen(), // the map draws itself; app changes go through refresh()
    escape,
    leave() {
      shown++;
      lookPanel = null;
      Engine.close();
      unloadThree();
    },
  });

  // Opens the map, centered on an office if given.
  function openMap(cwd) {
    if (ext.view.isOpen()) {
      if (cwd) {
        if (Engine.isOpen()) Engine.open(cwd);
        else focusKey = cwd;
      }
      return;
    }
    focusKey = cwd || null;
    ext.view.open();
  }

  ext.offices.setRoomAction?.(openMap); // older apps: the room on their office panel opens the map
  ext.palette.add(() => [{ icon: '🗺', label: ext.t('palette.map'), run: () => (ext.view.isOpen() ? ext.view.close() : openMap()) }]);
  ext.agents.onChange(() => Engine.refresh());

  return () => {
    shown++;
    Engine.close();
    unloadThree();
  };
});
