export type HeroAnimClipDef = {
  key: string;
  frames: readonly string[];
  frameRate: number;
  repeat: number;
};

export const HERO_SPRITE_KEYS: readonly string[] = [
  'hero_idle_0',
  'hero_idle_1',
  'hero_idle_2',
  'hero_idle_3',
  'hero_run_00',
  'hero_run_01',
  'hero_run_02',
  'hero_run_03',
  'hero_run_04',
  'hero_run_05',
  'hero_run_06',
  'hero_run_07',
  'hero_run_08',
  'hero_run_09',
  'hero_run_10',
  'hero_run_11',
  'hero_jump_0',
  'hero_jump_1',
  'hero_jump_2',
  'hero_apex_0',
  'hero_apex_1',
  'hero_fall_0',
  'hero_fall_1',
  'hero_fall_2',
  'hero_land_0',
  'hero_land_1',
  'hero_bump_0',
  'hero_bump_1',
  'hero_hurt_0',
  'hero_hurt_1',
  'hero_tumble_0',
  'hero_tumble_1',
];

export const HERO_ANIM_CLIPS: readonly HeroAnimClipDef[] = [
  {
    key: 'hero_idle',
    frames: ['hero_idle_0', 'hero_idle_1', 'hero_idle_2', 'hero_idle_3'],
    frameRate: 4,
    repeat: -1,
  },
  {
    key: 'hero_run',
    frames: [
      'hero_run_00',
      'hero_run_01',
      'hero_run_02',
      'hero_run_03',
      'hero_run_04',
      'hero_run_05',
      'hero_run_06',
      'hero_run_07',
      'hero_run_08',
      'hero_run_09',
      'hero_run_10',
      'hero_run_11',
    ],
    frameRate: 16,
    repeat: -1,
  },
  {
    key: 'hero_jump_rise',
    frames: ['hero_jump_0', 'hero_jump_1', 'hero_jump_2'],
    frameRate: 14,
    repeat: 0,
  },
  {
    key: 'hero_jump_apex',
    frames: ['hero_apex_0', 'hero_apex_1'],
    frameRate: 8,
    repeat: -1,
  },
  {
    key: 'hero_fall',
    frames: ['hero_fall_0', 'hero_fall_1', 'hero_fall_2'],
    frameRate: 10,
    repeat: 0,
  },
  {
    key: 'hero_land',
    frames: ['hero_land_0', 'hero_land_1'],
    frameRate: 18,
    repeat: 0,
  },
  {
    key: 'hero_bump',
    frames: ['hero_bump_0', 'hero_bump_1'],
    frameRate: 12,
    repeat: 0,
  },
  {
    key: 'hero_hurt',
    frames: ['hero_hurt_0', 'hero_hurt_1'],
    frameRate: 8,
    repeat: -1,
  },
  {
    key: 'hero_tumble',
    frames: ['hero_tumble_0', 'hero_tumble_1'],
    frameRate: 12,
    repeat: -1,
  },
];
