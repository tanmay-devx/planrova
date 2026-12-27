import React, { useState, useEffect } from 'react';
import { View, Text, StyleSheet, TouchableOpacity, ScrollView, TextInput } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import Ionicons from '@expo/vector-icons/Ionicons';
import { useFirestoreData } from '../hooks/useFirestoreData';
import { COLORS, FONTS } from '../theme';
import { AnimatedProgressBar, FadeInView } from '../components/Motion';
import { WELLBEING_STORAGE_KEYS } from '../../../shared/domain/wellbeing/wellbeing.types';
import { mergeWellbeingCheckIn } from '../../../shared/domain/migrations/cross-platform-keys';

export default function WellbeingScreen() {
  const [habits, setHabits] = useFirestoreData(WELLBEING_STORAGE_KEYS.HABITS, []);
  const [hydration, setHydration] = useFirestoreData('hydration', { water: 0, target: 2000 });
  const [hydrationLogs, setHydrationLogs] = useFirestoreData(WELLBEING_STORAGE_KEYS.HYDRATION_LOGS, []);
  const [routines, setRoutines] = useFirestoreData(WELLBEING_STORAGE_KEYS.ROUTINES, [
    {
      id: 'rtn_morning',
      title: 'Morning Routine',
      steps: [
        { id: 's1', title: 'Hydrate 500ml', isCompleted: false },
        { id: 's2', title: '10 min stretch', isCompleted: false }
      ]
    }
  ]);
  const [checkIns, setCheckIns, checkInsLoading] = useFirestoreData(WELLBEING_STORAGE_KEYS.CHECK_INS, []);
  const [legacyCheckIn, setLegacyCheckIn, legacyCheckInLoading] = useFirestoreData('wellbeing_check_in_today', null);

  const todayStr = new Date().toLocaleDateString('en-CA');

  // Migrate legacy single-object check-in into canonical wellbeing_check_ins array once hydrated
  useEffect(() => {
    if (checkInsLoading || legacyCheckInLoading || !legacyCheckIn) return;
    const merged = mergeWellbeingCheckIn(checkIns, legacyCheckIn, todayStr);
    if (merged.length !== (checkIns || []).length) {
      setCheckIns(merged);
    }
    setLegacyCheckIn(null);
  }, [checkInsLoading, legacyCheckInLoading, legacyCheckIn, todayStr]);

  const checkIn = (Array.isArray(checkIns) ? checkIns.find(c => c && c.dateKey === todayStr) : null) || { dateKey: todayStr, energyLevel: 3, personalNote: '', note: '' };
  const setCheckIn = (nextObj) => {
    const updated = {
      id: checkIn.id || `ci_${todayStr}`,
      dateKey: todayStr,
      energyLevel: nextObj.energyLevel ?? checkIn.energyLevel ?? 3,
      moodLabel: nextObj.moodLabel || checkIn.moodLabel || 'neutral',
      personalNote: nextObj.note ?? nextObj.personalNote ?? '',
      note: nextObj.note ?? nextObj.personalNote ?? ''
    };
    const list = Array.isArray(checkIns) ? [...checkIns] : [];
    const idx = list.findIndex(c => c && c.dateKey === todayStr);
    if (idx >= 0) list[idx] = updated;
    else list.unshift(updated);
    setCheckIns(list);
  };

  const [noteDraft, setNoteDraft] = useState(checkIn?.personalNote || checkIn?.note || '');

  useEffect(() => {
    setNoteDraft(checkIn?.personalNote || checkIn?.note || '');
  }, [checkIn?.personalNote, checkIn?.note]);

  const commitNoteDraft = () => {
    if (noteDraft !== (checkIn?.personalNote || checkIn?.note || '')) {
      setCheckIn({ ...checkIn, note: noteDraft });
    }
  };

  const toggleHabit = (habitId) => {
    const updated = habits.map(h => {
      if (h.id === habitId) {
        const existing = Array.isArray(h.completionDates)
          ? h.completionDates
          : (Array.isArray(h.logs) ? h.logs : []);
        const dates = [...existing];
        const isDone = dates.includes(todayStr);
        const newDates = isDone ? dates.filter(d => d !== todayStr) : [...dates, todayStr];
        const newStreak = isDone ? Math.max(0, (h.currentStreak || h.streak || 1) - 1) : (h.currentStreak || h.streak || 0) + 1;
        return {
          ...h,
          completionDates: newDates,
          logs: newDates,
          currentStreak: newStreak,
          streak: newStreak,
          fire: newStreak
        };
      }
      return h;
    });
    setHabits(updated);
  };

  const addWater = (ml) => {
    const newVol = (hydration.water || 0) + ml;
    setHydration({ ...hydration, water: newVol });
    const newLog = {
      id: Date.now().toString(),
      timestamp: Date.now(),
      name: 'Water',
      icon: 'water-outline',
      amount: ml,
      color: '#4B6BFB',
      time: new Date().toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit' })
    };
    setHydrationLogs([newLog, ...(Array.isArray(hydrationLogs) ? hydrationLogs : [])]);
  };

  const toggleStep = (routineId, stepId) => {
    const updated = routines.map(r => {
      if (r.id === routineId) {
        const steps = (r.steps || []).map(s => s.id === stepId ? { ...s, isCompleted: !s.isCompleted } : s);
        return { ...r, steps };
      }
      return r;
    });
    setRoutines(updated);
  };

  const hydrationPct = hydration.target > 0
    ? Math.min(100, Math.round(((hydration.water || 0) / hydration.target) * 100))
    : 0;

  return (
    <SafeAreaView style={styles.container} edges={['bottom']}>
      <ScrollView contentContainerStyle={styles.scrollContent}>
        <View style={styles.header}>
          <Text style={styles.headerTitle}>Wellbeing Workspace</Text>
        </View>

        {/* Hydration Card */}
        <FadeInView delay={0} offsetY={10}>
        <View style={styles.card}>
          <View style={styles.cardHeader}>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
              <Ionicons name="water-outline" size={16} color={COLORS.gold} />
              <Text style={[styles.cardTitle, { marginBottom: 0 }]}>Daily Hydration</Text>
            </View>
            <Text style={styles.badge}>{hydration.water || 0} / {hydration.target || 2000} ml</Text>
          </View>
          <AnimatedProgressBar
            progress={hydrationPct}
            height={8}
            trackColor={COLORS.surfaceElevated}
            fillColor={COLORS.gold}
            style={{ marginBottom: 12 }}
          />
          <View style={styles.quickAddRow}>
            <TouchableOpacity style={styles.quickAddBtn} onPress={() => addWater(250)}>
              <Text style={styles.quickAddText}>+ 250 ml (Glass)</Text>
            </TouchableOpacity>
            <TouchableOpacity style={styles.quickAddBtn} onPress={() => addWater(500)}>
              <Text style={styles.quickAddText}>+ 500 ml (Bottle)</Text>
            </TouchableOpacity>
          </View>
        </View>
        </FadeInView>

        {/* Reflection Check-In */}
        <View style={styles.card}>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, marginBottom: 10 }}>
            <Ionicons name="leaf-outline" size={16} color={COLORS.success} />
            <Text style={[styles.cardTitle, { marginBottom: 0 }]}>Daily Reflection</Text>
          </View>
          <View style={styles.energyRow}>
            <Text style={styles.energyLabel}>Energy (1-5):</Text>
            {[1, 2, 3, 4, 5].map(lvl => (
              <TouchableOpacity
                key={lvl}
                style={[styles.energyBtn, checkIn.energyLevel === lvl && styles.energyBtnActive]}
                onPress={() => setCheckIn({ ...checkIn, energyLevel: lvl })}
              >
                <Text style={[styles.energyBtnText, checkIn.energyLevel === lvl && styles.energyBtnTextActive]}>{lvl}</Text>
              </TouchableOpacity>
            ))}
          </View>
          <TextInput
            style={styles.input}
            placeholder="A quick note about how you feel..."
            placeholderTextColor={COLORS.textMuted}
            value={noteDraft}
            onChangeText={setNoteDraft}
            onBlur={commitNoteDraft}
            onSubmitEditing={commitNoteDraft}
          />
        </View>

        {/* Habits Checklist */}
        <View style={styles.card}>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, marginBottom: 10 }}>
            <Ionicons name="flame-outline" size={16} color={COLORS.gold} />
            <Text style={[styles.cardTitle, { marginBottom: 0 }]}>Today's Habits</Text>
          </View>
          {habits.map(h => {
            const isCompleted = (h.completionDates || h.logs || []).includes(todayStr);
            return (
              <TouchableOpacity key={h.id} style={styles.itemRow} onPress={() => toggleHabit(h.id)}>
                <Ionicons
                  name={isCompleted ? 'checkbox' : 'square-outline'}
                  size={22}
                  color={isCompleted ? COLORS.success : COLORS.textSecondary}
                />
                <Text style={[styles.itemText, isCompleted && styles.completedText]}>{h.name || h.title}</Text>
                <Text style={styles.streakText}>{h.currentStreak || 0}d</Text>
              </TouchableOpacity>
            );
          })}
          {habits.length === 0 && <Text style={styles.emptyText}>No habits scheduled for today.</Text>}
        </View>

        {/* Routines Checklist */}
        <View style={styles.card}>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, marginBottom: 10 }}>
            <Ionicons name="repeat-outline" size={16} color={COLORS.gold} />
            <Text style={[styles.cardTitle, { marginBottom: 0 }]}>Active Routines</Text>
          </View>
          {routines.map(r => (
            <View key={r.id} style={styles.routineBlock}>
              <Text style={styles.routineTitle}>{r.title}</Text>
              {(r.steps || []).map(step => (
                <TouchableOpacity key={step.id} style={styles.itemRow} onPress={() => toggleStep(r.id, step.id)}>
                  <Ionicons
                    name={step.isCompleted ? 'checkbox' : 'square-outline'}
                    size={20}
                    color={step.isCompleted ? COLORS.gold : COLORS.textSecondary}
                  />
                  <Text style={[styles.itemText, step.isCompleted && styles.completedText]}>{step.title}</Text>
                </TouchableOpacity>
              ))}
            </View>
          ))}
        </View>
      </ScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: COLORS.bg },
  scrollContent: { padding: 16, paddingBottom: 40 },
  header: { marginBottom: 16 },
  headerTitle: { fontFamily: FONTS.bold, fontSize: 22, color: COLORS.textPrimary },
  card: { backgroundColor: COLORS.surface, padding: 16, borderRadius: 14, borderWidth: 1, borderColor: COLORS.border, marginBottom: 16 },
  cardHeader: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: 8 },
  cardTitle: { fontFamily: FONTS.bold, fontSize: 15, color: COLORS.textPrimary, marginBottom: 10 },
  badge: { fontFamily: FONTS.bold, fontSize: 13, color: COLORS.gold },
  progressBarBg: { height: 8, backgroundColor: COLORS.surfaceElevated, borderRadius: 4, overflow: 'hidden', marginBottom: 12 },
  progressBarFill: { height: '100%', borderRadius: 4 },
  quickAddRow: { flexDirection: 'row', gap: 10 },
  quickAddBtn: { flex: 1, backgroundColor: COLORS.surfaceElevated, paddingVertical: 10, borderRadius: 10, alignItems: 'center', borderWidth: 1, borderColor: COLORS.border },
  quickAddText: { fontFamily: FONTS.semiBold, color: COLORS.textPrimary, fontSize: 13 },
  energyRow: { flexDirection: 'row', alignItems: 'center', gap: 8, marginBottom: 10 },
  energyLabel: { fontFamily: FONTS.medium, fontSize: 13, color: COLORS.textSecondary },
  energyBtn: { width: 40, height: 40, borderRadius: 20, borderWidth: 1, borderColor: COLORS.border, justifyContent: 'center', alignItems: 'center' },
  energyBtnActive: { backgroundColor: COLORS.gold, borderColor: COLORS.gold },
  energyBtnText: { fontFamily: FONTS.semiBold, color: COLORS.textPrimary, fontSize: 13 },
  energyBtnTextActive: { color: COLORS.bg },
  input: { fontFamily: FONTS.medium, backgroundColor: COLORS.bg, color: COLORS.textPrimary, borderWidth: 1, borderColor: COLORS.border, borderRadius: 10, padding: 12, fontSize: 13 },
  itemRow: { flexDirection: 'row', alignItems: 'center', paddingVertical: 8 },
  itemText: { fontFamily: FONTS.medium, flex: 1, color: COLORS.textPrimary, marginLeft: 10, fontSize: 14 },
  completedText: { textDecorationLine: 'line-through', color: COLORS.textMuted },
  streakText: { fontFamily: FONTS.bold, fontSize: 13, color: COLORS.gold },
  emptyText: { fontFamily: FONTS.medium, color: COLORS.textSecondary, fontSize: 13, textAlign: 'center', paddingVertical: 10 },
  routineBlock: { marginBottom: 12 },
  routineTitle: { fontFamily: FONTS.bold, fontSize: 14, color: COLORS.textPrimary, marginBottom: 4 }
});

