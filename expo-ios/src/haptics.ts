import * as Haptics from 'expo-haptics';

import type { HapticStyle } from './bridge';

/**
 * Triggers native Taptic Engine feedback for a game haptic event.
 * Never throws or rejects on simulators or devices without haptic hardware.
 */
export async function triggerHaptic(style: HapticStyle): Promise<void> {
  try {
    switch (style) {
      case 'light':
        await Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
        break;
      case 'medium':
        await Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium);
        break;
      case 'heavy':
        await Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Heavy);
        break;
      case 'success':
        await Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
        break;
      case 'warning':
        await Haptics.notificationAsync(Haptics.NotificationFeedbackType.Warning);
        break;
      case 'error':
        await Haptics.notificationAsync(Haptics.NotificationFeedbackType.Error);
        break;
    }
  } catch {
    // Ignore unsupported hardware / simulator haptic errors.
  }
}
