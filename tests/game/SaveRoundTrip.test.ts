/**
 * @vitest-environment jsdom
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import * as THREE from 'three';

// Only WebGL is replaced. Scenes, events, cookies and game logic are all real.
vi.mock('../../src/renderer/Renderer3D', () => ({
  Renderer3D: class {
    private scene = new THREE.Scene();
    private camera = new THREE.PerspectiveCamera();
    constructor(private canvas: HTMLCanvasElement) {}
    getScene() { return this.scene; }
    getCamera() { return this.camera; }
    getRenderer() { return { domElement: this.canvas }; }
    add(object: THREE.Object3D) { this.scene.add(object); }
    render() {}
    dispose() {}
  },
}));

const COOKIE = 'princess_puzzle_save';

const R = 'ruby', S = 'sapphire', E = 'emerald', D = 'diamond';
const A = 'amethyst', G = 'gold_bracelet', P = 'pearl_earring';

// Swapping (7,2) with (6,2) lines up four rubies on the bottom row.
const FOUR_MATCH_BOARD = [
  [S, E, D, A, G, P, S, E],
  [D, A, G, P, S, E, D, A],
  [G, P, S, E, D, A, G, P],
  [S, E, D, A, G, P, S, E],
  [D, A, G, P, S, E, D, A],
  [G, P, S, E, D, A, G, P],
  [S, E, R, A, G, P, S, E],
  [R, R, D, R, S, E, D, A],
];

// The format written before powerups were saved
const OLD_SAVE = {
  princessId: 'ivy',
  score: 12,
  boardState: FOUR_MATCH_BOARD,
  collection: { ruby: 5, emerald: 7 },
  dragonCounter: 1,
  savedAt: '2026-01-02T03:04:05.000Z',
};

// eslint-disable-next-line @typescript-eslint/no-explicit-any
let game: any;
let notes: number[] = []; // Frequency of each sound played

/** Load the page: new DOM and new modules, but the same cookies. */
async function loadPage(): Promise<void> {
  if (game) game.stop();
  vi.resetModules();
  document.body.innerHTML = '<canvas id="game-canvas"></canvas><div id="ui-overlay"></div>';
  const { Game } = await import('../../src/game/Game');
  game = new Game();
  game.start();
}

function button(text: string): HTMLButtonElement | undefined {
  return Array.from(document.querySelectorAll('button')).find(b => b.textContent === text);
}

function click(text: string): void {
  const found = button(text);
  if (!found) throw new Error(`No "${text}" button on screen`);
  found.click();
}

function pause(): void {
  document.getElementById('purse-score')!.click();
}

function startNewGame(princess: string): void {
  click('Play');
  const card = Array.from(document.querySelectorAll<HTMLElement>('.princess-card'))
    .find(c => c.textContent!.includes(princess))!;
  card.click();
  click('Skip');
}

function writeSave(data: unknown): void {
  document.cookie = `${COOKIE}=${encodeURIComponent(JSON.stringify(data))}; path=/`;
}

function readSave() {
  const raw = document.cookie.split('; ').find(c => c.startsWith(`${COOKIE}=`));
  return raw ? JSON.parse(decodeURIComponent(raw.slice(COOKIE.length + 1))) : null;
}

function clearCookies(): void {
  for (const cookie of document.cookie.split('; ')) {
    document.cookie = `${cookie.split('=')[0]}=; expires=Thu, 01 Jan 1970 00:00:00 GMT; path=/`;
  }
}

async function swap(a: [number, number], b: [number, number]): Promise<void> {
  void game.gameScene.trySwap({ row: a[0], col: a[1] }, { row: b[0], col: b[1] });
  do {
    await vi.advanceTimersByTimeAsync(100);
  } while (game.gameScene.isProcessing);
}

async function playAnyMove(): Promise<void> {
  const move = game.gameScene.findValidMove();
  await swap([move.pos1.row, move.pos1.col], [move.pos2.row, move.pos2.col]);
}

function powerups(): string[] {
  return game.gameScene.getBoard().getAllGems()
    .filter((g: { powerup: string }) => g.powerup !== 'none')
    .map((g: { powerup: string; type: string; position: { row: number; col: number } }) =>
      `${g.powerup} ${g.type} ${g.position.row},${g.position.col}`);
}

const shownScore = () => document.querySelector('.score-value')!.textContent;
const savedMessage = () =>
  Array.from(document.body.children).some(el => el.textContent === 'Game Saved!');

describe('save, reload and continue', () => {
  beforeEach(() => {
    vi.useFakeTimers({
      toFake: ['setTimeout', 'clearTimeout', 'Date', 'performance',
        'requestAnimationFrame', 'cancelAnimationFrame'],
    });
    vi.spyOn(console, 'log').mockImplementation(() => {});
    const context = new Proxy({}, {
      get: (_t, key) => key === 'createImageData' || key === 'getImageData'
        ? (w: number, h: number) => ({ data: new Uint8ClampedArray(w * h * 4) })
        : () => ({ addColorStop: () => {} }),
      set: () => true,
    });
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(context as never);
    Element.prototype.animate = vi.fn(() => ({})) as never;
    clearCookies();
    notes = [];
    vi.stubGlobal('AudioContext', class {
      state = 'running';
      currentTime = 0;
      destination = {};
      createGain() {
        return { connect() {}, gain: { setValueAtTime() {}, exponentialRampToValueAtTime() {} } };
      }
      createOscillator() {
        const frequency = { value: 0 };
        return { connect() {}, frequency, start: () => notes.push(frequency.value), stop() {} };
      }
    });
  });

  afterEach(() => {
    game.stop();
    game = null;
    clearCookies();
    vi.useRealTimers();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('keeps progress through play, save, reload, continue, play, save, reload', async () => {
    await loadPage();
    startNewGame('Marina');
    await playAnyMove();
    const firstTotal = game.gameScene.getScore();
    expect(firstTotal).toBeGreaterThan(0);
    pause();
    click('Save');
    expect(savedMessage()).toBe(true);
    const firstBoard = game.gameScene.getBoard().toArray();

    await loadPage();
    click('Continue');
    expect(shownScore()).toBe(String(firstTotal));
    expect(game.gameScene.getBoard().toArray()).toEqual(firstBoard);

    await playAnyMove();
    const secondTotal = game.gameScene.getScore();
    expect(secondTotal).toBeGreaterThan(firstTotal);
    pause();
    click('Save');
    expect(savedMessage()).toBe(true);
    const secondBoard = game.gameScene.getBoard().toArray();
    const secondPowerups = powerups();

    await loadPage();
    click('Continue');
    expect(shownScore()).toBe(String(secondTotal));
    expect(game.gameScene.getBoard().toArray()).toEqual(secondBoard);
    expect(powerups()).toEqual(secondPowerups);
    expect(readSave().princessId).toBe('marina');
  });

  it('loads a save in the old format and can save it again', async () => {
    writeSave(OLD_SAVE);
    await loadPage();
    click('Continue');

    expect(shownScore()).toBe('12');
    expect(game.gameScene.getBoard().toArray()).toEqual(FOUR_MATCH_BOARD);
    expect(powerups()).toEqual([]);
    expect(game.gameScene.getController().getConsecutiveSmallChains()).toBe(1);
    expect(document.getElementById('princess-ability')!.textContent).toContain("Nature's Bounty");

    pause();
    click('Save');
    expect(savedMessage()).toBe(true);
    expect(readSave()).toMatchObject({
      princessId: 'ivy',
      boardState: FOUR_MATCH_BOARD,
      collection: OLD_SAVE.collection,
      dragonCounter: 1,
    });
    expect(readSave().savedAt).not.toBe(OLD_SAVE.savedAt);
  });

  it('keeps Star and Rainbow gems', async () => {
    writeSave(OLD_SAVE);
    await loadPage();
    click('Continue');
    game.gameScene.spawnBonusPowerup('star');
    game.gameScene.spawnBonusPowerup('rainbow');
    const before = powerups();
    expect(before).toHaveLength(2);
    pause();
    click('Save');

    await loadPage();
    click('Continue');
    expect(powerups()).toEqual(before);
  });

  it('saves the continued princess, not the last one picked', async () => {
    writeSave(OLD_SAVE);
    await loadPage();
    startNewGame('Marina');
    pause();
    click('Menu');
    click('Yes, Exit');
    click('Continue');
    pause();
    click('Save');
    expect(readSave().princessId).toBe('ivy');
  });

  it('does not say the game was saved when the browser drops the cookie', async () => {
    await loadPage();
    startNewGame('Marina');
    pause();
    const blocked = vi.spyOn(document, 'cookie', 'set').mockImplementation(() => {});
    click('Save');
    blocked.mockRestore();
    expect(savedMessage()).toBe(false);
    expect(document.body.textContent).toContain('Could not save');
  });

  it('offers Continue only when there is a save that can be loaded', async () => {
    await loadPage();
    expect(button('Continue')).toBeUndefined();

    document.cookie = `${COOKIE}=not-json; path=/`;
    await loadPage();
    expect(button('Continue')).toBeUndefined();

    writeSave({});
    await loadPage();
    expect(button('Continue')).toBeUndefined();

    writeSave(OLD_SAVE);
    await loadPage();
    expect(button('Continue')).toBeDefined();
  });

  it('offers Continue on the menu as soon as a game has been saved', async () => {
    await loadPage();
    startNewGame('Marina');
    pause();
    click('Save');
    click('Menu');
    click('Yes, Exit');
    expect(button('Continue')).toBeDefined();
  });

  it('starts a new game with no streak and the lowest hint cost', async () => {
    writeSave(OLD_SAVE);
    await loadPage();
    click('Continue');
    game.gameScene.showHint();
    game.gameScene.showHint();
    await swap([6, 2], [7, 2]);
    expect(game.gameScene.moveStreak).toBeGreaterThan(0);
    pause();
    click('Menu');
    click('Yes, Exit');

    startNewGame('Marina');
    expect(game.gameScene.moveStreak).toBe(0);
    game.gameScene.getDragonEvent().addToCollection('ruby', 10);
    game.gameScene.showHint();
    expect(game.gameScene.getScore()).toBe(8);
  });

  it('does not carry the stolen gem count into a loaded game', async () => {
    writeSave(OLD_SAVE);
    await loadPage();
    startNewGame('Marina');
    game.gameScene.getDragonEvent().addToCollection('ruby', 10);
    game.gameScene.getDragonEvent().stealFromCollection();
    pause();
    click('Menu');
    click('Yes, Exit');
    click('Continue');
    expect(game.gameScene.getDragonEvent().getTotalStolenByDragon()).toBe(0);
  });

  it('leaves the next game alone when the last one is quit during a match', async () => {
    writeSave(OLD_SAVE);
    await loadPage();
    click('Continue');
    const errors: unknown[] = [];
    game.gameScene.trySwap({ row: 6, col: 2 }, { row: 7, col: 2 })
      .catch((error: unknown) => errors.push(error));
    await vi.advanceTimersByTimeAsync(100);
    pause();
    click('Menu');
    click('Yes, Exit');
    await vi.advanceTimersByTimeAsync(5000);

    startNewGame('Marina');
    await vi.advanceTimersByTimeAsync(5000);
    expect(errors).toEqual([]);
    expect(game.gameScene.moveStreak).toBe(0);
    expect(game.gameScene.getScore()).toBe(0);
    expect(game.gameScene.isProcessing).toBe(false);
  });

  it('does not let a dragon from the last game steal from the next one', async () => {
    writeSave(OLD_SAVE);
    await loadPage();
    startNewGame('Marina');
    const { eventBus } = await import('../../src/utils/EventBus');
    eventBus.emit('dragonEvent');
    pause();
    click('Menu');
    click('Yes, Exit');
    click('Continue');
    await vi.advanceTimersByTimeAsync(10000);
    expect(game.gameScene.getScore()).toBe(12);
    expect(document.getElementById('dragon-warning')).toBeNull();
  });

  it('announces live matches once per cascade step without counting gems twice', async () => {
    writeSave(OLD_SAVE);
    await loadPage();
    const { eventBus } = await import('../../src/utils/EventBus');
    const removed = vi.fn();
    eventBus.on('gemsRemoved', removed);
    click('Continue');
    const particles = vi.spyOn(game.gameScene.particleSystem, 'emitCollect');
    void game.gameScene.trySwap({ row: 6, col: 2 }, { row: 7, col: 2 });
    while (game.gameScene.getScore() === 12) {
      await vi.advanceTimersByTimeAsync(16);
    }

    expect(removed).toHaveBeenCalledTimes(1);
    expect(removed.mock.calls[0][0]).toMatchObject([{ length: 4, type: 'ruby' }]);
    expect(removed.mock.calls[0][1]).toBe(1);
    expect(particles).toHaveBeenCalledTimes(4);
    expect(game.gameScene.getScore()).toBe(16);
    expect(notes).toEqual([440, 659.25]); // Swap, then the four-match note
  });

  it('plays the combo sound on a cascade', async () => {
    writeSave(OLD_SAVE);
    await loadPage();
    click('Continue');
    // The first three new gems join the new Star to make another ruby match
    vi.spyOn(game.gameScene, 'getRandomGemType')
      .mockReturnValueOnce('ruby').mockReturnValueOnce('ruby').mockReturnValueOnce('ruby');
    await swap([6, 2], [7, 2]);
    expect(notes).toContain(880);
  });

  it('remembers the mute button after a reload', async () => {
    writeSave(OLD_SAVE);
    await loadPage();
    click('Continue');
    const muteButton = () => document.getElementById('mute-button')!;
    expect(muteButton().getAttribute('aria-label')).toBe('Turn sound off');
    muteButton().click();
    expect(muteButton().getAttribute('aria-label')).toBe('Turn sound on');

    await loadPage();
    click('Continue');
    expect(muteButton().getAttribute('aria-label')).toBe('Turn sound on');
    await swap([6, 2], [7, 2]);
    expect(notes).toEqual([]);

    muteButton().click();
    await playAnyMove();
    expect(notes).toContain(440);
  });
});
