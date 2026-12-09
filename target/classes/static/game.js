(() => {
    "use strict";

    const COLS = 6;
    const ROWS = 12;
    const COLORS = {
        red: { fill: "#ff6689", light: "#ffadc0", dark: "#cd3e68" },
        blue: { fill: "#64a9ff", light: "#b1d5ff", dark: "#3d70d4" },
        green: { fill: "#64dfad", light: "#b1f5d7", dark: "#31a879" },
        yellow: { fill: "#ffd363", light: "#fff0a8", dark: "#d99b35" },
        purple: { fill: "#bd8aff", light: "#e1c4ff", dark: "#8558d2" }
    };
    const COLOR_NAMES = Object.keys(COLORS);
    const ORIENTATIONS = [
        { x: 0, y: -1 },
        { x: 1, y: 0 },
        { x: 0, y: 1 },
        { x: -1, y: 0 }
    ];
    const CLEAR_FLASH_MS = 130;
    const GRAVITY_STEP_MS = 120;
    const MUSIC_STEP_MS = 250;
    const MUSIC_BARS = [
        { bass: 130.81, chord: [261.63, 329.63, 392.00], melody: [523.25, 659.25, 783.99, 659.25, 587.33, 659.25, 523.25, 392.00] },
        { bass: 110.00, chord: [220.00, 261.63, 329.63], melody: [440.00, 523.25, 659.25, 523.25, 392.00, 523.25, 659.25, 783.99] },
        { bass: 87.31, chord: [174.61, 220.00, 261.63], melody: [523.25, 698.46, 783.99, 698.46, 659.25, 523.25, 440.00, 523.25] },
        { bass: 98.00, chord: [196.00, 246.94, 293.66], melody: [587.33, 783.99, 880.00, 783.99, 698.46, 587.33, 523.25, 392.00] }
    ];

    const canvas = document.querySelector("#game-canvas");
    const ctx = canvas.getContext("2d");
    const nextCanvas = document.querySelector("#next-canvas");
    const nextCtx = nextCanvas.getContext("2d");
    const scoreElement = document.querySelector("#score");
    const bestElement = document.querySelector("#best-score");
    const chainElement = document.querySelector("#chain");
    const startButton = document.querySelector("#start-button");
    const startLabel = document.querySelector("#start-label");
    const pauseButton = document.querySelector("#pause-button");
    const pauseLabel = document.querySelector("#pause-label");
    const soundButton = document.querySelector("#sound-button");

    let board;
    let activePair;
    let nextPair;
    let clearingCells = new Set();
    let clearFlashVisible = false;
    let isResolving = false;
    let resolutionToken = 0;
    let status = "ready";
    let score = 0;
    let bestScore = loadBestScore();
    let lastFrame = 0;
    let fallTimer = 0;
    let fallInterval = 780;
    let cellSize = 32;
    let boardLeft = 0;
    let boardTop = 0;
    let audioContext;
    let audioMasterGain;
    let musicTimer = null;
    let musicStep = 0;
    let muted = false;
    let chainDisplayTimer;

    function loadBestScore() {
        try {
            return Number(window.localStorage.getItem("puyo-pop-best")) || 0;
        } catch (error) {
            return 0;
        }
    }

    function createPair() {
        return {
            x: 2,
            y: 1,
            rotation: 0,
            colors: [randomColor(), randomColor()]
        };
    }

    function randomColor() {
        return COLOR_NAMES[Math.floor(Math.random() * COLOR_NAMES.length)];
    }

    function resetGame() {
        resolutionToken += 1;
        isResolving = false;
        clearingCells = new Set();
        clearFlashVisible = false;
        board = Array.from({ length: ROWS }, () => Array(COLS).fill(null));
        score = 0;
        fallTimer = 0;
        fallInterval = 780;
        nextPair = createPair();
        status = "playing";
        chainElement.textContent = "—";
        spawnPair();
        updateStats();
        updateButtons();
    }

    function spawnPair() {
        activePair = nextPair;
        activePair.x = 2;
        activePair.y = 1;
        activePair.rotation = 0;
        nextPair = createPair();
        drawNext();
        if (!canPlace(activePair.x, activePair.y, activePair.rotation)) {
            status = "over";
            stopMusic();
            updateButtons();
        }
    }

    function getPairCells(x, y, rotation) {
        const offset = ORIENTATIONS[rotation];
        return [
            { x, y, color: activePair.colors[0] },
            { x: x + offset.x, y: y + offset.y, color: activePair.colors[1] }
        ];
    }

    function canPlace(x, y, rotation) {
        return getPairCells(x, y, rotation).every(cell =>
            cell.x >= 0 &&
            cell.x < COLS &&
            cell.y < ROWS &&
            (cell.y < 0 || board[cell.y][cell.x] === null)
        );
    }

    function movePair(dx, dy) {
        if (status !== "playing" || !activePair) return false;
        if (!canPlace(activePair.x + dx, activePair.y + dy, activePair.rotation)) return false;
        activePair.x += dx;
        activePair.y += dy;
        if (dx !== 0) playTone(220, 0.025);
        return true;
    }

    function rotatePair(direction = 1) {
        if (status !== "playing" || !activePair) return;
        const nextRotation = (activePair.rotation + direction + ORIENTATIONS.length) % ORIENTATIONS.length;
        for (const kick of [0, -1, 1, -2]) {
            if (canPlace(activePair.x + kick, activePair.y, nextRotation)) {
                activePair.x += kick;
                activePair.rotation = nextRotation;
                playTone(direction > 0 ? 360 : 300, 0.045);
                return;
            }
        }
    }

    function hardDrop() {
        if (status !== "playing" || !activePair) return;
        let distance = 0;
        while (canPlace(activePair.x, activePair.y + 1, activePair.rotation)) {
            activePair.y += 1;
            distance += 1;
        }
        if (distance > 0) {
            score += distance * 2;
            playTone(170, 0.09);
        }
        lockPair();
    }

    async function lockPair() {
        if (!activePair || status !== "playing" || isResolving) return;
        for (const cell of getPairCells(activePair.x, activePair.y, activePair.rotation)) {
            if (cell.y < 0) {
                status = "over";
                stopMusic();
                updateStats();
                updateButtons();
                return;
            }
            board[cell.y][cell.x] = cell.color;
        }
        activePair = null;
        fallTimer = 0;
        isResolving = true;
        const token = ++resolutionToken;
        updateStats();
        updateButtons();
        await applyGravity(token);
        if (token !== resolutionToken || status !== "playing") return;
        await resolveChains(token);
        if (token !== resolutionToken || status !== "playing") return;
        isResolving = false;
        spawnPair();
        updateStats();
        updateButtons();
    }

    function findGroups() {
        const visited = Array.from({ length: ROWS }, () => Array(COLS).fill(false));
        const groups = [];
        for (let y = 0; y < ROWS; y += 1) {
            for (let x = 0; x < COLS; x += 1) {
                const color = board[y][x];
                if (!color || visited[y][x]) continue;
                const group = [];
                const queue = [{ x, y }];
                visited[y][x] = true;
                for (let index = 0; index < queue.length; index += 1) {
                    const cell = queue[index];
                    group.push(cell);
                    for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
                        const nx = cell.x + dx;
                        const ny = cell.y + dy;
                        if (
                            nx >= 0 && nx < COLS && ny >= 0 && ny < ROWS &&
                            !visited[ny][nx] && board[ny][nx] === color
                        ) {
                            visited[ny][nx] = true;
                            queue.push({ x: nx, y: ny });
                        }
                    }
                }
                if (group.length >= 4) groups.push(group);
            }
        }
        return groups;
    }

    async function applyGravity(token) {
        let moved;
        do {
            if (token !== resolutionToken || status !== "playing") return;
            moved = false;
            for (let x = 0; x < COLS; x += 1) {
                for (let y = ROWS - 2; y >= 0; y -= 1) {
                    if (board[y][x] !== null && board[y + 1][x] === null) {
                        board[y + 1][x] = board[y][x];
                        board[y][x] = null;
                        moved = true;
                    }
                }
            }
            if (moved) {
                draw();
                await wait(GRAVITY_STEP_MS);
            }
        } while (moved);
    }

    async function animateClear(groups, token) {
        clearingCells = new Set(groups.flatMap(group => group.map(cell => cell.y * COLS + cell.x)));
        for (const visible of [false, true, false, true]) {
            if (token !== resolutionToken || status !== "playing") return false;
            clearFlashVisible = visible;
            draw();
            await wait(CLEAR_FLASH_MS);
        }
        if (token !== resolutionToken || status !== "playing") return false;
        for (const group of groups) {
            for (const cell of group) board[cell.y][cell.x] = null;
        }
        clearingCells = new Set();
        clearFlashVisible = false;
        draw();
        return true;
    }

    async function resolveChains(token) {
        let chain = 0;
        let cleared = 0;
        let groups;
        while (token === resolutionToken && status === "playing" && (groups = findGroups()).length > 0) {
            chain += 1;
            let colorBonus = 0;
            const colors = new Set();
            let groupBonus = 0;
            for (const group of groups) {
                colors.add(board[group[0].y][group[0].x]);
                groupBonus += group.length >= 11 ? 10 : group.length >= 8 ? 7 : group.length >= 6 ? 4 : group.length >= 5 ? 2 : 0;
            }
            colorBonus = colors.size >= 4 ? 12 : colors.size === 3 ? 6 : colors.size === 2 ? 3 : 0;
            const chainBonus = chain === 1 ? 0 : Math.min(999, 8 * Math.pow(2, chain - 2));
            const multiplier = Math.max(1, chainBonus + colorBonus + groupBonus);
            const count = groups.reduce((total, group) => total + group.length, 0);
            if (!await animateClear(groups, token)) return;
            score += count * 10 * multiplier;
            cleared += count;
            updateStats();
            playClearSound(chain, count);
            await applyGravity(token);
        }
        if (token !== resolutionToken || status !== "playing") return;
        if (chain > 0) {
            chainElement.textContent = `${chain} ${chain === 1 ? "CHAIN" : "CHAINS"}!`;
            clearTimeout(chainDisplayTimer);
            chainDisplayTimer = window.setTimeout(() => {
                if (status === "playing") chainElement.textContent = "—";
            }, 1700);
        }
        if (cleared > 0) {
            updateStats();
            draw();
        }
    }

    function updateStats() {
        scoreElement.textContent = String(score).padStart(6, "0");
        bestElement.textContent = String(bestScore).padStart(6, "0");
        if (score > bestScore) {
            bestScore = score;
            bestElement.textContent = String(bestScore).padStart(6, "0");
            try {
                window.localStorage.setItem("puyo-pop-best", String(bestScore));
            } catch (error) {
                // Best score still works for the current session when storage is unavailable.
            }
        }
    }

    function updateButtons() {
        const running = status === "playing";
        pauseButton.disabled = isResolving || (status !== "playing" && status !== "paused");
        pauseLabel.textContent = status === "paused" ? "ゲームに戻る" : "一時停止";
        startLabel.textContent = status === "ready" || status === "over" || status === "ended" ? "ゲームスタート" : "もう一度プレイ";
        startButton.querySelector(".play-icon").textContent = running ? "↻" : "▶";
    }

    function startOrRestart() {
        resetGame();
        startMusic();
        canvas.focus({ preventScroll: true });
    }

    function togglePause() {
        if (isResolving) return;
        if (status === "playing") {
            status = "paused";
            stopMusic();
        } else if (status === "paused") {
            status = "playing";
            lastFrame = performance.now();
            startMusic();
        }
        updateButtons();
    }

    function endGame() {
        if (status !== "playing" && status !== "paused") return;
        resolutionToken += 1;
        isResolving = false;
        clearingCells = new Set();
        clearFlashVisible = false;
        status = "ended";
        stopMusic();
        updateButtons();
    }

    function handleAction(action) {
        if (isResolving) return;
        if (action === "left") movePair(-1, 0);
        if (action === "right") movePair(1, 0);
        if (action === "down" && movePair(0, 1)) {
            score += 1;
            updateStats();
        } else if (action === "down" && status === "playing") {
            lockPair();
        }
        if (action === "rotate") rotatePair();
        if (action === "rotate-left") rotatePair(-1);
        if (action === "drop") hardDrop();
    }

    function onKeyDown(event) {
        const actions = {
            ArrowLeft: "left",
            ArrowRight: "right",
            ArrowDown: "down",
            ArrowUp: "rotate",
            " ": "drop"
        };
        if (event.key.toLowerCase() === "q") {
            event.preventDefault();
            endGame();
            return;
        }
        if (event.key.toLowerCase() === "p" || event.key === "Escape") {
            event.preventDefault();
            togglePause();
            return;
        }
        if (event.key.toLowerCase() === "m") {
            event.preventDefault();
            toggleMute();
            return;
        }
        if (event.key.toLowerCase() === "z") {
            event.preventDefault();
            handleAction("rotate-left");
            return;
        }
        if (event.key === "Enter" && (status === "ready" || status === "over" || status === "ended")) {
            startOrRestart();
            return;
        }
        const action = actions[event.key];
        if (action) {
            event.preventDefault();
            handleAction(action);
        }
    }

    function resizeCanvas() {
        const rect = canvas.getBoundingClientRect();
        const ratio = Math.min(window.devicePixelRatio || 1, 2);
        canvas.width = Math.round(rect.width * ratio);
        canvas.height = Math.round(rect.height * ratio);
        ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
        const width = rect.width;
        const height = rect.height;
        cellSize = Math.min((height - 24) / ROWS, (width - 100) / COLS);
        boardLeft = Math.round((width - COLS * cellSize) / 2);
        boardTop = Math.round((height - ROWS * cellSize) / 2);
        draw();
        drawNext();
    }

    function drawPuyo(context, x, y, size, colorName, opacity = 1) {
        const palette = COLORS[colorName];
        if (!palette) return;
        const radius = size * 0.39;
        const centerX = x + size / 2;
        const centerY = y + size / 2;
        context.save();
        context.globalAlpha = opacity;
        context.shadowColor = palette.dark;
        context.shadowBlur = size * 0.12;
        context.shadowOffsetY = size * 0.06;
        const gradient = context.createRadialGradient(
            centerX - radius * 0.33, centerY - radius * 0.45, radius * 0.05,
            centerX, centerY, radius * 1.1
        );
        gradient.addColorStop(0, palette.light);
        gradient.addColorStop(0.35, palette.fill);
        gradient.addColorStop(1, palette.dark);
        context.fillStyle = gradient;
        context.beginPath();
        context.arc(centerX, centerY, radius, 0, Math.PI * 2);
        context.fill();
        context.shadowColor = "transparent";
        context.fillStyle = "rgba(255,255,255,.65)";
        context.beginPath();
        context.ellipse(centerX - radius * 0.28, centerY - radius * 0.38, radius * 0.19, radius * 0.1, -0.5, 0, Math.PI * 2);
        context.fill();
        context.fillStyle = "#342d58";
        context.beginPath();
        context.ellipse(centerX - radius * 0.22, centerY + radius * 0.05, radius * 0.055, radius * 0.095, 0, 0, Math.PI * 2);
        context.ellipse(centerX + radius * 0.22, centerY + radius * 0.05, radius * 0.055, radius * 0.095, 0, 0, Math.PI * 2);
        context.fill();
        context.restore();
    }

    function drawCell(x, y, colorName, opacity = 1) {
        drawPuyo(ctx, boardLeft + x * cellSize, boardTop + y * cellSize, cellSize, colorName, opacity);
    }

    function drawOverlay(title, subtitle, hint) {
        const width = canvas.clientWidth;
        const height = canvas.clientHeight;
        const compact = width < 430;
        ctx.fillStyle = "rgba(12, 14, 35, .73)";
        ctx.fillRect(0, 0, width, height);
        const centerX = width / 2;
        const centerY = height / 2;
        ctx.textAlign = "center";
        ctx.textBaseline = "middle";
        ctx.fillStyle = "#ff83c4";
        ctx.font = `800 ${compact ? 30 : 39}px "M PLUS Rounded 1c", sans-serif`;
        ctx.fillText(title, centerX, centerY - 25);
        ctx.fillStyle = "#f4f1ff";
        ctx.font = `700 ${compact ? 12 : 14}px "M PLUS Rounded 1c", sans-serif`;
        ctx.fillText(subtitle, centerX, centerY + 12);
        ctx.fillStyle = "#b4b1d5";
        ctx.font = `500 ${compact ? 9 : 11}px "DM Sans", sans-serif`;
        ctx.fillText(hint, centerX, centerY + 38);
        ctx.textAlign = "start";
    }

    function draw() {
        if (!ctx || !canvas.clientWidth) return;
        const width = canvas.clientWidth;
        const height = canvas.clientHeight;
        ctx.clearRect(0, 0, width, height);
        ctx.fillStyle = "#11152f";
        ctx.fillRect(0, 0, width, height);

        const fieldWidth = COLS * cellSize;
        const fieldHeight = ROWS * cellSize;
        ctx.fillStyle = "rgba(23, 28, 57, .7)";
        ctx.fillRect(boardLeft, boardTop, fieldWidth, fieldHeight);
        for (let y = 0; y < ROWS; y += 1) {
            for (let x = 0; x < COLS; x += 1) {
                ctx.fillStyle = (x + y) % 2 === 0 ? "rgba(104, 119, 190, .055)" : "rgba(104, 119, 190, .025)";
                ctx.fillRect(boardLeft + x * cellSize, boardTop + y * cellSize, cellSize, cellSize);
                ctx.strokeStyle = "rgba(155, 164, 237, .075)";
                ctx.lineWidth = 0.6;
                ctx.strokeRect(boardLeft + x * cellSize, boardTop + y * cellSize, cellSize, cellSize);
                if (board?.[y]?.[x]) {
                    const isClearing = clearingCells.has(y * COLS + x);
                    drawCell(x, y, board[y][x], isClearing && !clearFlashVisible ? 0.18 : 1);
                }
            }
        }

        if (activePair && status === "playing") {
            const ghostY = findGhostY();
            for (const cell of getPairCells(activePair.x, ghostY, activePair.rotation)) {
                if (cell.y >= 0) drawCell(cell.x, cell.y, cell.color, 0.22);
            }
            for (const cell of getPairCells(activePair.x, activePair.y, activePair.rotation)) {
                if (cell.y >= 0) drawCell(cell.x, cell.y, cell.color);
            }
        }

        if (status === "ready") drawOverlay("ぷよぷよ", "ぷよをつなげて消そう！", "ボタンを押してスタート");
        if (status === "paused") drawOverlay("PAUSE", "ひとやすみ中", "P またはボタンで再開");
        if (status === "over") drawOverlay("GAME OVER", `スコア  ${String(score).padStart(6, "0")}`, "もう一度プレイしてみよう！");
        if (status === "ended") drawOverlay("GAME END", `スコア  ${String(score).padStart(6, "0")}`, "もう一度プレイしてみよう！");
    }

    function findGhostY() {
        let ghostY = activePair.y;
        while (canPlace(activePair.x, ghostY + 1, activePair.rotation)) ghostY += 1;
        return ghostY;
    }

    function drawNext() {
        if (!nextCtx || !nextCanvas.clientWidth) return;
        const ratio = Math.min(window.devicePixelRatio || 1, 2);
        const width = nextCanvas.clientWidth;
        const height = nextCanvas.clientHeight;
        nextCanvas.width = Math.round(width * ratio);
        nextCanvas.height = Math.round(height * ratio);
        nextCtx.setTransform(ratio, 0, 0, ratio, 0, 0);
        nextCtx.clearRect(0, 0, width, height);
        if (!nextPair) return;
        const size = Math.min(35, height * 0.57);
        const centerX = width / 2;
        drawPuyo(nextCtx, centerX - size / 2, height * 0.07, size, nextPair.colors[1]);
        drawPuyo(nextCtx, centerX - size / 2, height * 0.45, size, nextPair.colors[0]);
    }

    function frame(timestamp) {
        if (status === "playing" && activePair && !isResolving) {
            const elapsed = Math.min(timestamp - lastFrame, 100);
            fallTimer += elapsed;
            if (fallTimer >= fallInterval) {
                fallTimer = 0;
                if (!movePair(0, 1)) lockPair();
            }
        }
        lastFrame = timestamp;
        draw();
        window.requestAnimationFrame(frame);
    }

    function wait(milliseconds) {
        return new Promise(resolve => window.setTimeout(resolve, milliseconds));
    }

    function ensureAudioContext() {
        if (!window.AudioContext) throw new Error("Web Audio API is not supported by this browser.");
        audioContext ??= new window.AudioContext();
        if (!audioMasterGain) {
            audioMasterGain = audioContext.createGain();
            audioMasterGain.gain.value = muted ? 0 : 0.45;
            audioMasterGain.connect(audioContext.destination);
        }
        if (audioContext.state === "suspended") {
            audioContext.resume().catch(disableAudio);
        }
    }

    function playNote(frequency, duration, volume, waveform, startTime = audioContext.currentTime) {
        const oscillator = audioContext.createOscillator();
        const noteGain = audioContext.createGain();
        oscillator.type = waveform;
        oscillator.frequency.setValueAtTime(frequency, startTime);
        noteGain.gain.setValueAtTime(0.0001, startTime);
        noteGain.gain.linearRampToValueAtTime(volume, startTime + 0.012);
        noteGain.gain.exponentialRampToValueAtTime(0.0001, startTime + duration);
        oscillator.connect(noteGain);
        noteGain.connect(audioMasterGain);
        oscillator.start(startTime);
        oscillator.stop(startTime + duration + 0.01);
    }

    function playClearSound(chain, count) {
        if (muted) return;
        try {
            ensureAudioContext();
            const startTime = audioContext.currentTime;
            const pop = audioContext.createOscillator();
            const popGain = audioContext.createGain();
            pop.type = "triangle";
            pop.frequency.setValueAtTime(360 + chain * 45, startTime);
            pop.frequency.exponentialRampToValueAtTime(920 + chain * 70, startTime + 0.075);
            popGain.gain.setValueAtTime(0.0001, startTime);
            popGain.gain.linearRampToValueAtTime(count >= 6 ? 0.15 : 0.12, startTime + 0.008);
            popGain.gain.exponentialRampToValueAtTime(0.0001, startTime + 0.13);
            pop.connect(popGain);
            popGain.connect(audioMasterGain);
            pop.start(startTime);
            pop.stop(startTime + 0.14);
            playNote(880 + chain * 55, 0.11, 0.055, "sine", startTime + 0.035);
            playNote(1174 + chain * 70, 0.14, 0.04, "triangle", startTime + 0.085);
        } catch (error) {
            disableAudio(error);
        }
    }

    function playTone(frequency, duration) {
        if (muted) return;
        try {
            ensureAudioContext();
            playNote(frequency, duration, 0.07, "sine");
        } catch (error) {
            disableAudio(error);
        }
    }

    function playMusicStep() {
        const bar = MUSIC_BARS[Math.floor(musicStep / 8) % MUSIC_BARS.length];
        const beat = musicStep % 8;
        playNote(bar.melody[beat], 0.19, 0.075, "triangle");
        if (beat === 0) {
            playNote(bar.bass, 0.52, 0.09, "sine");
            for (const frequency of bar.chord) {
                playNote(frequency, 0.48, 0.012, "triangle");
            }
        }
        musicStep = (musicStep + 1) % (MUSIC_BARS.length * 8);
    }

    function startMusic() {
        if (muted || musicTimer !== null) return;
        try {
            ensureAudioContext();
            playMusicStep();
            musicTimer = window.setInterval(() => {
                try {
                    playMusicStep();
                } catch (error) {
                    disableAudio(error);
                }
            }, MUSIC_STEP_MS);
        } catch (error) {
            disableAudio(error);
        }
    }

    function stopMusic() {
        if (musicTimer === null) return;
        window.clearInterval(musicTimer);
        musicTimer = null;
    }

    function updateSoundButton() {
        soundButton.classList.toggle("muted", muted);
        soundButton.setAttribute("aria-label", muted ? "サウンドをオンにする (M)" : "サウンドをオフにする (M)");
    }

    function toggleMute() {
        muted = !muted;
        updateSoundButton();
        if (muted) {
            stopMusic();
            if (audioMasterGain && audioContext) {
                audioMasterGain.gain.setTargetAtTime(0, audioContext.currentTime, 0.02);
            }
            return;
        }
        try {
            ensureAudioContext();
            audioMasterGain.gain.setTargetAtTime(0.45, audioContext.currentTime, 0.02);
            playTone(520, 0.06);
            if (status === "playing") startMusic();
        } catch (error) {
            disableAudio(error);
        }
    }

    function disableAudio(error) {
        window.console.warn("Audio playback is unavailable.", error);
        muted = true;
        stopMusic();
        if (audioMasterGain && audioContext) {
            audioMasterGain.gain.setTargetAtTime(0, audioContext.currentTime, 0.02);
        }
        updateSoundButton();
    }

    startButton.addEventListener("click", startOrRestart);
    pauseButton.addEventListener("click", togglePause);
    soundButton.addEventListener("click", toggleMute);
    window.addEventListener("keydown", onKeyDown);
    window.addEventListener("resize", resizeCanvas);
    document.querySelectorAll(".touch-controls button").forEach(button => {
        button.addEventListener("pointerdown", event => {
            event.preventDefault();
            handleAction(button.dataset.action);
        });
    });

    board = Array.from({ length: ROWS }, () => Array(COLS).fill(null));
    nextPair = createPair();
    updateStats();
    updateButtons();
    updateSoundButton();
    resizeCanvas();
    window.requestAnimationFrame(frame);
})();
