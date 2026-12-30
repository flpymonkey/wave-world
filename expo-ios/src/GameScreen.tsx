import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Animated,
  Image,
  Pressable,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import * as ScreenOrientation from 'expo-screen-orientation';
import { StatusBar } from 'expo-status-bar';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import {
  WebView,
  type WebViewMessageEvent,
} from 'react-native-webview';
import type {
  WebViewErrorEvent,
  WebViewHttpErrorEvent,
} from 'react-native-webview/lib/WebViewTypes';

import {
  buildInjectedSaveScript,
  emptySave,
  parseBridgeMessage,
  pickPreferredSave,
  type Save,
} from './bridge';
import { triggerHaptic } from './haptics';
import { loadSave, persistSave } from './storage';

const DEFAULT_GAME_URL = 'https://wave-world-two.vercel.app';
const GAME_URL = process.env.EXPO_PUBLIC_GAME_URL?.trim() || DEFAULT_GAME_URL;

const APP_ICON = require('../assets/icon.png');

function stripQueryHashAndSlash(url: string): string {
  return url.split('#')[0].split('?')[0].replace(/\/+$/, '').toLowerCase();
}

function isMainDocumentUrl(eventUrl: string, targetUrl: string): boolean {
  if (!eventUrl) return true;
  const a = stripQueryHashAndSlash(eventUrl);
  const b = stripQueryHashAndSlash(targetUrl);
  return a === b || a === `${b}/index.html`;
}

export function GameScreen() {
  const insets = useSafeAreaInsets();
  const webViewRef = useRef<WebView | null>(null);
  const hasErrorRef = useRef(false);
  const latestSaveRef = useRef<Save>(emptySave());

  const [hydrated, setHydrated] = useState(false);
  const [initialSave, setInitialSave] = useState<Save | null>(null);
  const [webViewKey, setWebViewKey] = useState(0);
  const [isReady, setIsReady] = useState(false);
  const [showOverlay, setShowOverlay] = useState(true);
  const [hasError, setHasError] = useState(false);
  const [errorDetail, setErrorDetail] = useState<string | null>(null);

  const overlayOpacity = useRef(new Animated.Value(1)).current;
  const shimmerAnim = useRef(new Animated.Value(0)).current;

  // Lock device orientation to landscape on mount.
  useEffect(() => {
    ScreenOrientation.lockAsync(ScreenOrientation.OrientationLock.LANDSCAPE).catch(() => {
      // Ignore orientation lock failures on unsupported platforms/simulators.
    });
  }, []);

  // Hydrate persisted save before mounting WebView so initial injection is synchronous.
  useEffect(() => {
    let active = true;
    loadSave().then((loaded) => {
      if (!active) return;
      latestSaveRef.current = loaded;
      setInitialSave(loaded);
      setHydrated(true);
    });
    return () => {
      active = false;
    };
  }, []);

  // Subtle animated progress sweep while loading overlay is visible.
  useEffect(() => {
    if (!showOverlay || hasError) {
      shimmerAnim.stopAnimation();
      return;
    }
    const loop = Animated.loop(
      Animated.sequence([
        Animated.timing(shimmerAnim, {
          toValue: 1,
          duration: 1200,
          useNativeDriver: true,
        }),
        Animated.timing(shimmerAnim, {
          toValue: 0,
          duration: 1200,
          useNativeDriver: true,
        }),
      ]),
    );
    loop.start();
    return () => {
      loop.stop();
    };
  }, [hasError, shimmerAnim, showOverlay]);

  // Smoothly fade out the branded loading screen once game is ready or loaded.
  useEffect(() => {
    if (!isReady || hasError) return;
    const animation = Animated.timing(overlayOpacity, {
      toValue: 0,
      duration: 280,
      useNativeDriver: true,
    });
    animation.start(({ finished }) => {
      if (finished) {
        setShowOverlay(false);
      }
    });
    return () => {
      animation.stop();
    };
  }, [hasError, isReady, overlayOpacity]);

  const injectedScript = useMemo(
    () => buildInjectedSaveScript(initialSave),
    [initialSave],
  );

  const handleMessage = useCallback((event: WebViewMessageEvent) => {
    const message = parseBridgeMessage(event.nativeEvent.data);
    if (!message) return;

    switch (message.type) {
      case 'ready': {
        if (message.save) {
          const merged = pickPreferredSave(latestSaveRef.current, message.save);
          latestSaveRef.current = merged;
          void persistSave(merged);
        }
        if (!hasErrorRef.current) {
          setIsReady(true);
        }
        break;
      }
      case 'save': {
        latestSaveRef.current = message.save;
        void persistSave(message.save);
        break;
      }
      case 'haptic': {
        void triggerHaptic(message.style);
        break;
      }
    }
  }, []);

  const handleLoadStart = useCallback(() => {
    if (!hasErrorRef.current) {
      setIsReady(false);
      setShowOverlay(true);
      overlayOpacity.setValue(1);
    }
  }, [overlayOpacity]);

  const handleLoadEnd = useCallback(() => {
    if (!hasErrorRef.current) {
      setIsReady(true);
    }
  }, []);

  const handleError = useCallback((event: WebViewErrorEvent) => {
    hasErrorRef.current = true;
    setHasError(true);
    setErrorDetail(
      event.nativeEvent.description || 'Check your internet connection and try again.',
    );
  }, []);

  const handleHttpError = useCallback((event: WebViewHttpErrorEvent) => {
    const { statusCode, url, description } = event.nativeEvent;
    if (statusCode < 400 || !isMainDocumentUrl(url, GAME_URL)) {
      return;
    }
    hasErrorRef.current = true;
    setHasError(true);
    setErrorDetail(
      description ? `Server returned ${statusCode} (${description}).` : `Server returned HTTP ${statusCode}.`,
    );
  }, []);

  const handleRetry = useCallback(() => {
    hasErrorRef.current = false;
    setHasError(false);
    setErrorDetail(null);
    setIsReady(false);
    setShowOverlay(true);
    overlayOpacity.setValue(1);
    setInitialSave(latestSaveRef.current);
    setWebViewKey((k) => k + 1);
  }, [overlayOpacity]);

  const barTranslateX = shimmerAnim.interpolate({
    inputRange: [0, 1],
    outputRange: [-72, 136],
  });

  const safePaddingStyle = useMemo(
    () => ({
      paddingLeft: Math.max(insets.left, 24),
      paddingRight: Math.max(insets.right, 24),
      paddingTop: Math.max(insets.top, 16),
      paddingBottom: Math.max(insets.bottom, 16),
    }),
    [insets.bottom, insets.left, insets.right, insets.top],
  );

  return (
    <View style={styles.root}>
      <StatusBar hidden />

      {hydrated && (
        <WebView
          key={webViewKey}
          ref={webViewRef}
          source={{ uri: GAME_URL }}
          style={styles.webview}
          allowsInlineMediaPlayback
          mediaPlaybackRequiresUserAction={false}
          bounces={false}
          scrollEnabled={false}
          contentInsetAdjustmentBehavior="never"
          javaScriptEnabled
          domStorageEnabled
          cacheEnabled
          overScrollMode="never"
          showsHorizontalScrollIndicator={false}
          showsVerticalScrollIndicator={false}
          injectedJavaScriptBeforeContentLoaded={injectedScript}
          onMessage={handleMessage}
          onLoadStart={handleLoadStart}
          onLoadEnd={handleLoadEnd}
          onError={handleError}
          onHttpError={handleHttpError}
          onContentProcessDidTerminate={() => {
            webViewRef.current?.reload();
          }}
          renderError={() => <View style={styles.webviewFallback} />}
        />
      )}

      {showOverlay && !hasError && (
        <Animated.View
          pointerEvents={isReady ? 'none' : 'auto'}
          style={[
            styles.overlay,
            safePaddingStyle,
            { opacity: overlayOpacity },
          ]}
        >
          <View style={styles.brandCard}>
            <View style={styles.iconFrame}>
              <Image source={APP_ICON} style={styles.iconImage} resizeMode="cover" />
            </View>
            <Text style={styles.title}>WAVEWORLD</Text>
            <View style={styles.progressTrack}>
              <Animated.View
                style={[
                  styles.progressBar,
                  { transform: [{ translateX: barTranslateX }] },
                ]}
              />
            </View>
            <Text style={styles.subtitle}>Loading coast…</Text>
          </View>
        </Animated.View>
      )}

      {hasError && (
        <View style={[styles.overlay, safePaddingStyle]}>
          <View style={styles.errorCard}>
            <View style={styles.iconFrameSmall}>
              <Image source={APP_ICON} style={styles.iconImage} resizeMode="cover" />
            </View>
            <Text style={styles.errorTitle}>Can&apos;t reach WaveWorld</Text>
            <Text style={styles.errorBody}>
              {errorDetail ?? 'Please check your connection and try again.'}
            </Text>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Retry loading WaveWorld"
              style={({ pressed }) => [
                styles.retryButton,
                pressed && styles.retryButtonPressed,
              ]}
              onPress={handleRetry}
            >
              <Text style={styles.retryLabel}>Retry</Text>
            </Pressable>
            <Text style={styles.urlHint} numberOfLines={1} ellipsizeMode="middle">
              {GAME_URL}
            </Text>
          </View>
        </View>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  root: {
    flex: 1,
    backgroundColor: '#0B192C',
  },
  webview: {
    flex: 1,
    backgroundColor: '#0B192C',
  },
  webviewFallback: {
    flex: 1,
    backgroundColor: '#0B192C',
  },
  overlay: {
    ...StyleSheet.absoluteFillObject,
    backgroundColor: '#1B3B6F',
    alignItems: 'center',
    justifyContent: 'center',
  },
  brandCard: {
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 36,
    paddingVertical: 28,
    borderRadius: 24,
    backgroundColor: 'rgba(11, 25, 44, 0.72)',
    borderWidth: 1,
    borderColor: 'rgba(94, 174, 228, 0.32)',
  },
  iconFrame: {
    width: 84,
    height: 84,
    borderRadius: 20,
    overflow: 'hidden',
    borderWidth: 2,
    borderColor: 'rgba(245, 233, 214, 0.4)',
    marginBottom: 14,
    backgroundColor: '#0B192C',
  },
  iconFrameSmall: {
    width: 56,
    height: 56,
    borderRadius: 14,
    overflow: 'hidden',
    borderWidth: 1.5,
    borderColor: 'rgba(245, 233, 214, 0.36)',
    marginBottom: 10,
    backgroundColor: '#0B192C',
  },
  iconImage: {
    width: '100%',
    height: '100%',
  },
  title: {
    color: '#F5E9D6',
    fontSize: 22,
    fontWeight: '800',
    letterSpacing: 3,
    marginBottom: 14,
  },
  progressTrack: {
    width: 180,
    height: 6,
    borderRadius: 999,
    backgroundColor: 'rgba(245, 233, 214, 0.16)',
    overflow: 'hidden',
    marginBottom: 10,
  },
  progressBar: {
    width: 96,
    height: '100%',
    borderRadius: 999,
    backgroundColor: '#5EAEE4',
  },
  subtitle: {
    color: 'rgba(245, 233, 214, 0.78)',
    fontSize: 13,
    fontWeight: '600',
    letterSpacing: 0.4,
  },
  errorCard: {
    maxWidth: 420,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 32,
    paddingVertical: 24,
    borderRadius: 24,
    backgroundColor: 'rgba(11, 25, 44, 0.88)',
    borderWidth: 1,
    borderColor: 'rgba(94, 174, 228, 0.32)',
  },
  errorTitle: {
    color: '#F5E9D6',
    fontSize: 19,
    fontWeight: '800',
    marginBottom: 6,
    textAlign: 'center',
  },
  errorBody: {
    color: 'rgba(245, 233, 214, 0.78)',
    fontSize: 13,
    lineHeight: 18,
    textAlign: 'center',
    marginBottom: 16,
  },
  retryButton: {
    backgroundColor: '#5EAEE4',
    paddingHorizontal: 28,
    paddingVertical: 11,
    borderRadius: 999,
    marginBottom: 12,
  },
  retryButtonPressed: {
    opacity: 0.85,
    transform: [{ scale: 0.97 }],
  },
  retryLabel: {
    color: '#0B192C',
    fontSize: 15,
    fontWeight: '800',
    letterSpacing: 0.5,
  },
  urlHint: {
    color: 'rgba(245, 233, 214, 0.48)',
    fontSize: 11,
  },
});
