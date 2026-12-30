import AsyncStorage from '@react-native-async-storage/async-storage';

import { clampSave, emptySave, normalizeSave, type Save } from './bridge';

export const SAVE_KEY = 'waveworld_save_v1';

/**
 * Loads and validates persisted game progress from AsyncStorage.
 * Falls back to a clean empty save if missing, corrupted, or unreadable.
 */
export async function loadSave(): Promise<Save> {
  try {
    const raw = await AsyncStorage.getItem(SAVE_KEY);
    if (!raw || typeof raw !== 'string') {
      return emptySave();
    }
    const parsed: unknown = JSON.parse(raw);
    return normalizeSave(parsed) ?? emptySave();
  } catch {
    return emptySave();
  }
}

/**
 * Persists a validated copy of game progress to AsyncStorage.
 * Never throws so gameplay and shop actions cannot be interrupted by storage errors.
 */
export async function persistSave(save: Save): Promise<void> {
  try {
    const safe = clampSave(save);
    await AsyncStorage.setItem(SAVE_KEY, JSON.stringify(safe));
  } catch {
    // Ignore quota / storage availability errors.
  }
}
