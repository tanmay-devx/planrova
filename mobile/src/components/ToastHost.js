import React, { useState, useEffect, useRef } from 'react';
import { Animated, StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import Ionicons from '@expo/vector-icons/Ionicons';
import { subscribeToast } from '../utils/toast';
import { COLORS, FONTS, RADII } from '../theme';

const VARIANT_META = {
  success: { icon: 'checkmark-circle', color: COLORS.success, border: 'rgba(124,155,122,0.45)' },
  info: { icon: 'information-circle', color: COLORS.gold, border: COLORS.goldBorder },
  warning: { icon: 'warning', color: COLORS.warning, border: 'rgba(232,207,160,0.45)' },
  error: { icon: 'alert-circle', color: COLORS.danger, border: 'rgba(196,112,112,0.45)' },
};

export default function ToastHost() {
  const insets = useSafeAreaInsets();
  const [toast, setToast] = useState(null);
  const opacity = useRef(new Animated.Value(0)).current;
  const translateY = useRef(new Animated.Value(20)).current;
  const timerRef = useRef(null);
  const activeIdRef = useRef(null);

  const dismiss = (idToDismiss) => {
    if (timerRef.current) {
      clearTimeout(timerRef.current);
      timerRef.current = null;
    }
    const targetId = idToDismiss || activeIdRef.current;
    Animated.parallel([
      Animated.timing(opacity, { toValue: 0, duration: 180, useNativeDriver: true }),
      Animated.timing(translateY, { toValue: 16, duration: 180, useNativeDriver: true }),
    ]).start(({ finished }) => {
      if (finished && activeIdRef.current === targetId) {
        activeIdRef.current = null;
        setToast(null);
      }
    });
  };

  useEffect(() => {
    const unsubscribe = subscribeToast((next) => {
      if (timerRef.current) clearTimeout(timerRef.current);
      activeIdRef.current = next.id;
      setToast(next);
      opacity.setValue(0);
      translateY.setValue(20);
      Animated.parallel([
        Animated.timing(opacity, { toValue: 1, duration: 220, useNativeDriver: true }),
        Animated.spring(translateY, { toValue: 0, friction: 8, tension: 80, useNativeDriver: true }),
      ]).start();
      timerRef.current = setTimeout(() => dismiss(next.id), next.duration || 2600);
    });
    return () => {
      unsubscribe();
      if (timerRef.current) clearTimeout(timerRef.current);
    };
  }, []);

  if (!toast) return null;
  const meta = VARIANT_META[toast.variant] || VARIANT_META.info;

  return (
    <View
      pointerEvents="box-none"
      style={[styles.wrapper, { bottom: Math.max(insets.bottom, 16) + 74 }]}
    >
      <Animated.View style={{ opacity, transform: [{ translateY }], width: '100%' }}>
        <TouchableOpacity
          activeOpacity={0.9}
          onPress={dismiss}
          style={[styles.toast, { borderColor: meta.border }]}
        >
          <Ionicons name={meta.icon} size={18} color={meta.color} />
          <Text style={styles.text} numberOfLines={2}>{toast.message}</Text>
        </TouchableOpacity>
      </Animated.View>
    </View>
  );
}

const styles = StyleSheet.create({
  wrapper: {
    position: 'absolute',
    left: 20,
    right: 20,
    zIndex: 9999,
    elevation: 20,
    alignItems: 'center',
  },
  toast: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    backgroundColor: '#1C2029',
    borderWidth: 1,
    borderRadius: RADII.md,
    paddingVertical: 12,
    paddingHorizontal: 14,
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 6 },
    shadowOpacity: 0.35,
    shadowRadius: 12,
    elevation: 12,
  },
  text: {
    flex: 1,
    fontFamily: FONTS.semiBold,
    fontSize: 13,
    color: COLORS.textPrimary,
    lineHeight: 18,
  },
});
