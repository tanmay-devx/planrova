import React, { useState } from 'react';
import { TouchableOpacity, Alert, Modal, View, Text, StyleSheet, Pressable } from 'react-native';
import { createNativeStackNavigator } from '@react-navigation/native-stack';
import Ionicons from '@expo/vector-icons/Ionicons';
import { useNavigation } from '@react-navigation/native';

// Screens
import TabNavigator from './TabNavigator';
import FocusScreen from '../screens/FocusScreen';
import NotesScreen from '../screens/NotesScreen';
import BudgetScreen from '../screens/BudgetScreen';
import HydrationScreen from '../screens/HydrationScreen';
import ProfileScreen from '../screens/ProfileScreen';
import NotificationCenterScreen from '../screens/NotificationCenterScreen';
import AlarmScreen from '../screens/AlarmScreen';
import CalculatorScreen from '../screens/CalculatorScreen';
import AcademicScreen from '../screens/AcademicScreen';
import FinanceScreen from '../screens/FinanceScreen';
import WellbeingScreen from '../screens/WellbeingScreen';
import AIAssistantScreen from '../screens/AIAssistantScreen';
import ProjectsScreen from '../screens/ProjectsScreen';

const Stack = createNativeStackNavigator();

function HeaderOverflowMenu() {
  const navigation = useNavigation();
  const [menuOpen, setMenuOpen] = useState(false);

  const openProfile = () => {
    setMenuOpen(false);
    navigation.navigate('ProfileWorkspace');
  };

  const openHelp = () => {
    setMenuOpen(false);
    Alert.alert(
      'About Planrova',
      'Planrova helps you manage your habits, study schedules, budget, hydration, and wake up alarms with motivational missions.\n\n• Pull-to-refresh on Home to flush pending sync changes.\n• Use the Hub icon on Home to switch between workspaces quickly.'
    );
  };

  return (
    <>
      <TouchableOpacity
        onPress={() => setMenuOpen(true)}
        style={{ padding: 6, marginRight: 8 }}
        accessibilityRole="button"
        accessibilityLabel="Workspace menu"
      >
        <Ionicons name="ellipsis-vertical" size={20} color="#F3F1EC" />
      </TouchableOpacity>
      <Modal
        visible={menuOpen}
        transparent
        animationType="fade"
        onRequestClose={() => setMenuOpen(false)}
      >
        <Pressable style={menuStyles.overlay} onPress={() => setMenuOpen(false)}>
          <Pressable style={menuStyles.sheet} onPress={() => {}}>
            <View style={menuStyles.handle} />
            <Text style={menuStyles.heading}>Workspace Menu</Text>
            <TouchableOpacity style={menuStyles.row} onPress={openProfile}>
              <Ionicons name="person-circle-outline" size={20} color="#C2A878" style={menuStyles.rowIcon} />
              <Text style={menuStyles.rowText}>Student Profile</Text>
              <Ionicons name="chevron-forward" size={16} color="#5A6070" />
            </TouchableOpacity>
            <TouchableOpacity style={menuStyles.row} onPress={openHelp}>
              <Ionicons name="help-circle-outline" size={20} color="#C2A878" style={menuStyles.rowIcon} />
              <Text style={menuStyles.rowText}>Help & Support</Text>
              <Ionicons name="chevron-forward" size={16} color="#5A6070" />
            </TouchableOpacity>
            <TouchableOpacity style={menuStyles.cancelBtn} onPress={() => setMenuOpen(false)}>
              <Text style={menuStyles.cancelText}>Close</Text>
            </TouchableOpacity>
          </Pressable>
        </Pressable>
      </Modal>
    </>
  );
}

const menuStyles = StyleSheet.create({
  overlay: {
    flex: 1,
    backgroundColor: 'rgba(5, 7, 11, 0.72)',
    justifyContent: 'flex-end'
  },
  sheet: {
    backgroundColor: '#171B22',
    borderTopLeftRadius: 20,
    borderTopRightRadius: 20,
    borderTopWidth: 1,
    borderColor: 'rgba(255,255,255,0.08)',
    paddingHorizontal: 20,
    paddingTop: 12,
    paddingBottom: 28
  },
  handle: {
    width: 38,
    height: 4,
    borderRadius: 2,
    backgroundColor: 'rgba(255,255,255,0.16)',
    alignSelf: 'center',
    marginBottom: 14
  },
  heading: {
    fontFamily: 'PlusJakartaSans_700Bold',
    fontSize: 15,
    color: '#F3F1EC',
    marginBottom: 12
  },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingVertical: 14,
    borderBottomWidth: 1,
    borderBottomColor: 'rgba(255,255,255,0.06)'
  },
  rowIcon: {
    marginRight: 12
  },
  rowText: {
    flex: 1,
    fontFamily: 'PlusJakartaSans_600SemiBold',
    fontSize: 14,
    color: '#F3F1EC'
  },
  cancelBtn: {
    marginTop: 14,
    paddingVertical: 12,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.1)',
    alignItems: 'center'
  },
  cancelText: {
    fontFamily: 'PlusJakartaSans_600SemiBold',
    fontSize: 13,
    color: '#8B92A0'
  }
});

export default function RootNavigator() {
  return (
    <Stack.Navigator screenOptions={{ 
      headerShown: true,
      headerStyle: { backgroundColor: '#0F1115' },
      headerTintColor: '#F3F1EC',
      headerTitleStyle: { fontFamily: 'PlusJakartaSans_700Bold' },
      headerBackTitleVisible: false,
      headerRight: () => <HeaderOverflowMenu />,
      animation: 'slide_from_right'
    }}>
      <Stack.Screen 
        name="MainTabs" 
        component={TabNavigator} 
        options={{ headerShown: false }} 
      />
      <Stack.Screen 
        name="FocusWorkspace" 
        component={FocusScreen} 
        options={{ title: 'Focus Timer' }} 
      />
      <Stack.Screen 
        name="NotesWorkspace" 
        component={NotesScreen} 
        options={{ title: 'Subject Notes' }} 
      />
      <Stack.Screen 
        name="BudgetWorkspace" 
        component={BudgetScreen} 
        options={{ title: 'Student Budget' }} 
      />
      <Stack.Screen 
        name="HydrationWorkspace" 
        component={HydrationScreen} 
        options={{ title: 'Water Log' }} 
      />
      <Stack.Screen 
        name="ProfileWorkspace" 
        component={ProfileScreen} 
        options={{ title: 'Student Profile' }} 
      />
      <Stack.Screen 
        name="NotificationCenterWorkspace" 
        component={NotificationCenterScreen} 
        options={{ title: 'Quiet Hours & Reminders' }} 
      />
      <Stack.Screen 
        name="AlarmWorkspace" 
        component={AlarmScreen} 
        options={{ title: 'Daily Alarms & Missions' }} 
      />
      <Stack.Screen 
        name="CalculatorWorkspace" 
        component={CalculatorScreen} 
        options={{ title: 'Study Calculator', headerShown: false }} 
      />
      <Stack.Screen 
        name="AcademicWorkspace" 
        component={AcademicScreen} 
        options={{ title: 'Academic Workspace' }} 
      />
      <Stack.Screen 
        name="FinanceWorkspace" 
        component={FinanceScreen} 
        options={{ title: 'Finance Workspace' }} 
      />
      <Stack.Screen 
        name="WellbeingWorkspace" 
        component={WellbeingScreen} 
        options={{ title: 'Wellbeing Workspace' }} 
      />
      <Stack.Screen 
        name="AIAssistantWorkspace" 
        component={AIAssistantScreen} 
        options={{ title: 'AI Assistant' }} 
      />
      <Stack.Screen 
        name="ProjectsWorkspace" 
        component={ProjectsScreen} 
        options={{ title: 'Projects & Milestones' }} 
      />
    </Stack.Navigator>
  );
}
