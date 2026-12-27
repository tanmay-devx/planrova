import React, { useState, useEffect } from 'react';
import {
  View,
  Text,
  StyleSheet,
  Modal,
  TouchableOpacity,
  ScrollView,
  useWindowDimensions,
  Alert
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import Ionicons from '@expo/vector-icons/Ionicons';
import { useNavigation } from '@react-navigation/native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { auth } from '../firebase';
import { COLORS, FONTS, RADII } from '../theme';
import { FadeInView, PressScale } from './Motion';

// Organized into 4 focused life/study pillars — zero duplicates of bottom tabs (Notes/Timer)
const HUB_SECTIONS = [
  {
    id: 'academics',
    title: 'Academics',
    accent: COLORS.gold,
    bg: COLORS.goldSoft,
    items: [
      {
        id: 'academic',
        screenName: 'AcademicWorkspace',
        title: 'Academic',
        desc: 'Courses, attendance & GPA simulator',
        icon: 'school-outline',
      },
      {
        id: 'projects',
        screenName: 'ProjectsWorkspace',
        title: 'Projects',
        desc: 'Roadmaps & milestones',
        icon: 'briefcase-outline',
      },
      {
        id: 'calculator',
        screenName: 'CalculatorWorkspace',
        title: 'Calculator',
        desc: 'Quick math & CGPA tool',
        icon: 'calculator-outline',
      },
    ],
  },
  {
    id: 'time',
    title: 'Time & Alerts',
    accent: COLORS.warning,
    bg: 'rgba(232, 207, 160, 0.12)',
    items: [
      {
        id: 'alarm',
        screenName: 'AlarmWorkspace',
        title: 'Alarms & Sleep',
        desc: 'Wake missions & sleep logs',
        icon: 'alarm-outline',
      },
      {
        id: 'notifications',
        screenName: 'NotificationCenterWorkspace',
        title: 'Reminders',
        desc: 'Quiet hours & nudge style',
        icon: 'notifications-outline',
      },
    ],
  },
  {
    id: 'health_money',
    title: 'Health & Money',
    accent: COLORS.success,
    bg: COLORS.successSoft,
    items: [
      {
        id: 'water',
        screenName: 'HydrationWorkspace',
        title: 'Water Log',
        desc: 'Daily hydration & streaks',
        icon: 'water-outline',
      },
      {
        id: 'wellbeing',
        screenName: 'WellbeingWorkspace',
        title: 'Wellbeing',
        desc: 'Check-ins & daily routines',
        icon: 'heart-outline',
      },
      {
        id: 'budget',
        screenName: 'BudgetWorkspace',
        title: 'Budget',
        desc: 'Monthly spending & split bills',
        icon: 'cash-outline',
      },
      {
        id: 'finance',
        screenName: 'FinanceWorkspace',
        title: 'Finance',
        desc: 'Accounts, goals & cashflow',
        icon: 'card-outline',
      },
    ],
  },
  {
    id: 'assistant',
    title: 'Assistant & You',
    accent: COLORS.textPrimary,
    bg: 'rgba(243, 241, 236, 0.08)',
    items: [
      {
        id: 'ai',
        screenName: 'AIAssistantWorkspace',
        title: 'AI Assistant',
        desc: 'Smart daily planning help',
        icon: 'sparkles-outline',
      },
      {
        id: 'profile',
        screenName: 'ProfileWorkspace',
        title: 'Profile',
        desc: 'ID card, badges & settings',
        icon: 'person-outline',
      },
    ],
  },
];

export default function WorkspaceHubModal({ visible, onClose }) {
  const navigation = useNavigation();
  const { width } = useWindowDimensions();
  const tileWidth = (width - 60) / 2;

  const user = auth.currentUser;
  const fallbackName = user?.email
    ? user.email.split('@')[0].charAt(0).toUpperCase() + user.email.split('@')[0].slice(1)
    : 'Student';

  const [displayName, setDisplayName] = useState(fallbackName);

  useEffect(() => {
    if (!visible || !user?.uid) return;
    AsyncStorage.getItem(`planrova_${user.uid}_user_profile`)
      .then((raw) => {
        if (!raw) return;
        const parsed = JSON.parse(raw);
        if (parsed?.name && parsed.name.trim()) {
          setDisplayName(parsed.name.trim().split(' ')[0]);
        }
      })
      .catch(() => {});
  }, [visible, user?.uid]);

  const handleNavigate = (item, actionParam = null) => {
    onClose();
    setTimeout(() => {
      if (actionParam) {
        navigation.navigate(item.screenName, { action: actionParam });
      } else {
        navigation.navigate(item.screenName);
      }
    }, 100);
  };

  const handleLongPress = (item) => {
    if (item.id === 'budget') {
      Alert.alert('Quick Action', 'Jump straight to logging an expense?', [
        { text: 'Cancel', style: 'cancel' },
        { text: 'Log Expense', onPress: () => handleNavigate(item, 'log_expense') },
      ]);
    } else if (item.id === 'water') {
      Alert.alert('Quick Action', 'Jump straight to logging water?', [
        { text: 'Cancel', style: 'cancel' },
        { text: 'Log Water', onPress: () => handleNavigate(item, 'log_water') },
      ]);
    }
  };

  return (
    <Modal visible={visible} animationType="slide" presentationStyle="pageSheet" onRequestClose={onClose}>
      <SafeAreaView style={styles.container}>
        <View style={styles.header}>
          <View style={styles.headerTitleContainer}>
            <Ionicons name="grid-outline" size={22} color={COLORS.gold} />
            <Text style={styles.headerTitle} numberOfLines={1}>{displayName}'s Hub</Text>
          </View>
          <TouchableOpacity
            onPress={onClose}
            style={styles.closeBtn}
            hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }}
            accessibilityRole="button"
            accessibilityLabel="Close hub"
          >
            <Ionicons name="close" size={24} color={COLORS.textSecondary} />
          </TouchableOpacity>
        </View>
        <Text style={styles.subtitle}>All tools, organized by what you need</Text>

        <ScrollView contentContainerStyle={styles.scrollContent} showsVerticalScrollIndicator={false}>
          {HUB_SECTIONS.map((section, sectionIdx) => (
            <FadeInView
              key={`${section.id}-${visible ? 'open' : 'closed'}`}
              delay={sectionIdx * 55}
              duration={280}
              offsetY={10}
              style={styles.sectionBlock}
            >
              <Text style={styles.sectionLabel}>{section.title.toUpperCase()}</Text>
              <View style={styles.grid}>
                {section.items.map((item) => (
                  <PressScale
                    key={item.id}
                    scaleTo={0.96}
                    style={[styles.tile, { width: tileWidth }]}
                    onPress={() => handleNavigate(item)}
                    onLongPress={() => handleLongPress(item)}
                  >
                    <View style={styles.tileHeader}>
                      <View style={[styles.tileIconBg, { backgroundColor: section.bg }]}>
                        <Ionicons name={item.icon} size={18} color={section.accent} />
                      </View>
                      <Text style={styles.tileTitle} numberOfLines={1}>{item.title}</Text>
                    </View>
                    <Text style={styles.tileDesc} numberOfLines={2}>{item.desc}</Text>
                  </PressScale>
                ))}
              </View>
            </FadeInView>
          ))}
        </ScrollView>
      </SafeAreaView>
    </Modal>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: COLORS.bg },
  header: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingHorizontal: 22,
    paddingTop: 20,
    paddingBottom: 6,
  },
  headerTitleContainer: { flexDirection: 'row', alignItems: 'center', gap: 10, flex: 1, marginRight: 12 },
  headerTitle: { fontFamily: FONTS.bold, fontSize: 22, color: COLORS.textPrimary, flexShrink: 1 },
  closeBtn: { padding: 8 },
  subtitle: {
    fontFamily: FONTS.medium,
    color: COLORS.textSecondary,
    fontSize: 13,
    paddingHorizontal: 22,
    paddingBottom: 16,
    borderBottomWidth: 1,
    borderBottomColor: COLORS.border,
  },
  scrollContent: { padding: 22, paddingBottom: 40 },
  sectionBlock: { marginBottom: 20 },
  sectionLabel: {
    fontFamily: FONTS.bold,
    fontSize: 11,
    color: COLORS.textMuted,
    letterSpacing: 1.1,
    marginBottom: 10,
  },
  grid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    justifyContent: 'space-between',
    rowGap: 12,
  },
  tile: {
    backgroundColor: COLORS.surface,
    borderRadius: RADII.lg,
    padding: 14,
    borderWidth: 1,
    borderColor: COLORS.borderSubtle,
  },
  tileHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    marginBottom: 8,
    gap: 8,
  },
  tileIconBg: {
    width: 32,
    height: 32,
    borderRadius: 10,
    justifyContent: 'center',
    alignItems: 'center',
  },
  tileTitle: {
    fontFamily: FONTS.bold,
    fontSize: 14,
    color: COLORS.textPrimary,
    flex: 1,
  },
  tileDesc: {
    fontFamily: FONTS.regular,
    fontSize: 11,
    color: COLORS.textSecondary,
    lineHeight: 15,
  },
});
