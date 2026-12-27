import React, { useState, useMemo } from 'react';
import {
  View,
  Text,
  StyleSheet,
  ScrollView,
  TouchableOpacity,
  TextInput,
  Modal,
  Alert,
  ActivityIndicator,
  KeyboardAvoidingView,
  Platform
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import Ionicons from '@expo/vector-icons/Ionicons';
import { useFirestoreData } from '../hooks/useFirestoreData';
import { AnimatedProgressBar } from '../components/Motion';
import { showToast } from '../utils/toast';
import { COLORS, FONTS } from '../theme';
import { PROJECTS_STORAGE_KEYS } from '../../../shared/domain/projects/projects.types';
import { harmonizeProject, harmonizeMilestone, mergeById } from '../../../shared/domain/migrations/cross-platform-keys';

export default function ProjectsScreen() {
  const [projects = [], setProjects, projectsLoading = false] = useFirestoreData(PROJECTS_STORAGE_KEYS.PROJECTS, []);
  const [milestones = [], setMilestones] = useFirestoreData(PROJECTS_STORAGE_KEYS.MILESTONES, []);
  const [legacyProjects, setLegacyProjects, legacyProjectsLoading] = useFirestoreData('projects', []);
  const [legacyMilestones, setLegacyMilestones, legacyMilestonesLoading] = useFirestoreData('milestones', []);
  const [tasks = []] = useFirestoreData('tasks', []);

  // One-time non-destructive migration of legacy mobile keys ('projects' / 'milestones') into canonical keys
  React.useEffect(() => {
    if (projectsLoading || legacyProjectsLoading) return;
    if (Array.isArray(legacyProjects) && legacyProjects.length > 0) {
      const merged = mergeById(projects, legacyProjects, harmonizeProject);
      if (merged.length !== (projects || []).length) {
        setProjects(merged);
      }
      setLegacyProjects([]);
    }
  }, [projectsLoading, legacyProjectsLoading, legacyProjects]);

  React.useEffect(() => {
    if (legacyMilestonesLoading) return;
    if (Array.isArray(legacyMilestones) && legacyMilestones.length > 0) {
      const merged = mergeById(milestones, legacyMilestones, harmonizeMilestone);
      if (merged.length !== (milestones || []).length) {
        setMilestones(merged);
      }
      setLegacyMilestones([]);
    }
  }, [legacyMilestonesLoading, legacyMilestones]);

  const [activeFilter, setActiveFilter] = useState('all'); // 'all', 'in_progress', 'completed'
  const [modalVisible, setModalVisible] = useState(false);
  const [newTitle, setNewTitle] = useState('');
  const [newDesc, setNewDesc] = useState('');
  const [newTargetDate, setNewTargetDate] = useState('');
  const [newCategory, setNewCategory] = useState('work'); // 'work', 'study', 'personal'

  // Project Detail / Milestones Modal state
  const [selectedProjectId, setSelectedProjectId] = useState(null);
  const [newMilestoneTitle, setNewMilestoneTitle] = useState('');

  const selectedProject = useMemo(() => {
    const raw = (projects || []).find(p => p.id === selectedProjectId);
    return raw ? harmonizeProject(raw) : null;
  }, [projects, selectedProjectId]);

  const selectedMilestones = useMemo(
    () => (milestones || []).filter(m => (m.projectId || m.project_id) === selectedProjectId),
    [milestones, selectedProjectId]
  );

  const handleAddMilestone = () => {
    if (!selectedProjectId || !newMilestoneTitle.trim()) return;
    const ms = harmonizeMilestone({
      id: `ms_${Date.now()}`,
      projectId: selectedProjectId,
      project_id: selectedProjectId,
      title: newMilestoneTitle.trim(),
      status: 'pending',
      createdAt: new Date().toISOString()
    });
    setMilestones([...(milestones || []), ms]);
    setNewMilestoneTitle('');
    showToast('Milestone added', 'success');
  };

  const handleToggleMilestone = (msId) => {
    setMilestones(
      (milestones || []).map(m =>
        m.id === msId
          ? { ...m, status: m.status === 'completed' ? 'pending' : 'completed' }
          : m
      )
    );
  };

  const handleDeleteMilestone = (msId) => {
    setMilestones((milestones || []).filter(m => m.id !== msId));
  };

  const handleDeleteProject = (proj) => {
    Alert.alert(
      'Delete Project',
      `Delete "${proj.title}" and all of its milestones?`,
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Delete',
          style: 'destructive',
          onPress: () => {
            setProjects((projects || []).filter(p => p.id !== proj.id));
            setMilestones((milestones || []).filter(m => m.projectId !== proj.id));
            setSelectedProjectId(null);
            showToast('Project deleted', 'info');
          }
        }
      ]
    );
  };

  // Filter projects
  const filteredProjects = useMemo(() => {
    if (activeFilter === 'all') return projects;
    return projects.filter(p => p.status === activeFilter);
  }, [projects, activeFilter]);

  // Compute stats for each project (harmonizing web `name`/`project_id` and mobile `title`/`projectId`)
  const projectSummaries = useMemo(() => {
    return filteredProjects.map(rawProj => {
      const proj = harmonizeProject(rawProj);
      const projMilestones = (milestones || []).filter(m => (m.projectId || m.project_id) === proj.id);
      const projTasks = (tasks || []).filter(t => (t.projectId || t.project_id) === proj.id);

      const completedMilestones = projMilestones.filter(m => m.status === 'completed').length;
      const totalMilestones = projMilestones.length;

      const completedTasks = projTasks.filter(t => t.completed || t.status === 'completed').length;
      const totalTasks = projTasks.length;

      // Progress calculation
      let progress = 0;
      if (totalMilestones > 0 || totalTasks > 0) {
        const milestoneWeight = totalMilestones > 0 ? 0.6 : 0;
        const taskWeight = totalTasks > 0 ? (totalMilestones > 0 ? 0.4 : 1.0) : 0;
        const mScore = totalMilestones > 0 ? (completedMilestones / totalMilestones) : 0;
        const tScore = totalTasks > 0 ? (completedTasks / totalTasks) : 0;
        progress = Math.round((mScore * milestoneWeight + tScore * taskWeight) * 100);
      }

      // Health diagnostic (parse YYYY-MM-DD at local noon to avoid UTC midnight shift)
      let health = 'ON_TRACK';
      if (proj.targetDate) {
        const rawDate = String(proj.targetDate).slice(0, 10);
        const parsedTarget = /^\d{4}-\d{2}-\d{2}$/.test(rawDate) ? new Date(`${rawDate}T12:00:00`) : new Date(proj.targetDate);
        if (!Number.isNaN(parsedTarget.getTime())) {
          const daysRemaining = Math.ceil((parsedTarget - new Date()) / (1000 * 60 * 60 * 24));
          if (daysRemaining < 3 && progress < 60) {
            health = 'OFF_TRACK';
          } else if (daysRemaining < 7 && progress < 40) {
            health = 'AT_RISK';
          }
        }
      }

      return {
        ...proj,
        totalMilestones,
        completedMilestones,
        totalTasks,
        completedTasks,
        progress,
        health
      };
    });
  }, [filteredProjects, milestones, tasks]);

  const handleCreateProject = () => {
    if (!newTitle.trim()) {
      Alert.alert('Required Field', 'Please provide a project title.');
      return;
    }

    const trimmedDate = newTargetDate.trim();
    if (trimmedDate) {
      if (!/^\d{4}-\d{2}-\d{2}$/.test(trimmedDate) || Number.isNaN(new Date(`${trimmedDate}T12:00:00`).getTime())) {
        Alert.alert('Invalid Date', 'Please use YYYY-MM-DD format for the target deadline (e.g. 2026-12-31).');
        return;
      }
      const [yy, mm, dd] = trimmedDate.split('-').map(Number);
      const check = new Date(yy, mm - 1, dd);
      if (check.getFullYear() !== yy || check.getMonth() !== mm - 1 || check.getDate() !== dd) {
        Alert.alert('Invalid Date', 'Please enter a real calendar date in YYYY-MM-DD format.');
        return;
      }
    }

    const newProject = harmonizeProject({
      id: `proj_${Date.now()}`,
      name: newTitle.trim(),
      title: newTitle.trim(),
      description: newDesc.trim(),
      targetDate: trimmedDate || null,
      due_date: trimmedDate || null,
      category: newCategory,
      status: 'in_progress',
      createdAt: new Date().toISOString()
    });

    setProjects([...projects, newProject]);
    setNewTitle('');
    setNewDesc('');
    setNewTargetDate('');
    setModalVisible(false);
    showToast(`Created "${newProject.title}"`, 'success');
  };

  const toggleProjectStatus = (projId, currentStatus) => {
    const nextStatus = currentStatus === 'completed' ? 'in_progress' : 'completed';
    setProjects(projects.map(p => p.id === projId ? { ...p, status: nextStatus } : p));
  };

  const getHealthBadge = (health) => {
    if (health === 'OFF_TRACK') {
      return { label: 'Off Track', bg: 'rgba(239, 68, 68, 0.15)', color: '#ef4444' };
    }
    if (health === 'AT_RISK') {
      return { label: 'At Risk', bg: 'rgba(245, 158, 11, 0.15)', color: '#f59e0b' };
    }
    return { label: 'On Track', bg: 'rgba(16, 185, 129, 0.15)', color: '#10b981' };
  };

  return (
    <SafeAreaView style={styles.container} edges={['bottom']}>
      {/* Header */}
      <View style={styles.header}>
        <View>
          <Text style={styles.headerTitle}>Projects Workspace</Text>
          <Text style={styles.headerSubtitle}>
            {projectSummaries.length} {activeFilter === 'all' ? 'total' : activeFilter} project{projectSummaries.length === 1 ? '' : 's'}
          </Text>
        </View>
        <TouchableOpacity
          style={styles.addBtn}
          onPress={() => setModalVisible(true)}
        >
          <Ionicons name="add" size={20} color="#0F1115" />
          <Text style={styles.addBtnText}>New Project</Text>
        </TouchableOpacity>
      </View>

      {/* Filter Tabs */}
      <View style={styles.filterRow}>
        {['all', 'in_progress', 'completed'].map(f => (
          <TouchableOpacity
            key={f}
            style={[styles.filterTab, activeFilter === f && styles.filterTabActive]}
            onPress={() => setActiveFilter(f)}
          >
            <Text style={[styles.filterTabText, activeFilter === f && styles.filterTabTextActive]}>
              {f === 'all' ? 'All' : f === 'in_progress' ? 'In Progress' : 'Completed'}
            </Text>
          </TouchableOpacity>
        ))}
      </View>

      {/* Projects List */}
      {projectsLoading ? (
        <View style={styles.centerContainer}>
          <ActivityIndicator size="large" color="#C2A878" />
        </View>
      ) : projectSummaries.length === 0 ? (
        <View style={styles.centerContainer}>
          <Ionicons name="briefcase-outline" size={48} color="#5A6070" />
          <Text style={styles.emptyTitle}>No projects in this view</Text>
          <Text style={styles.emptySubtitle}>Tap "+ New Project" to create your first milestone-driven initiative.</Text>
        </View>
      ) : (
        <ScrollView contentContainerStyle={styles.scrollList}>
          {projectSummaries.map(proj => {
            const badge = getHealthBadge(proj.health);
            return (
              <TouchableOpacity
                key={proj.id}
                style={styles.projectCard}
                activeOpacity={0.82}
                onPress={() => {
                  setSelectedProjectId(proj.id);
                  setNewMilestoneTitle('');
                }}
                accessibilityRole="button"
                accessibilityLabel={`Open project ${proj.title}`}
              >
                <View style={styles.cardHeader}>
                  <View style={{ flex: 1, marginRight: 8 }}>
                    <Text style={styles.projTitle}>{proj.title}</Text>
                    {proj.description ? (
                      <Text style={styles.projDesc} numberOfLines={2}>{proj.description}</Text>
                    ) : null}
                  </View>
                  <View style={[styles.healthBadge, { backgroundColor: badge.bg }]}>
                    <Text style={[styles.healthText, { color: badge.color }]}>{badge.label}</Text>
                  </View>
                </View>

                {/* Progress Bar */}
                <View style={styles.progressContainer}>
                  <View style={{ flex: 1 }}>
                    <AnimatedProgressBar
                      progress={proj.progress}
                      height={6}
                      trackColor="rgba(255,255,255,0.06)"
                      fillColor={COLORS.gold}
                    />
                  </View>
                  <Text style={styles.progressPercent}>{proj.progress}%</Text>
                </View>

                {/* Stats & Metadata Row */}
                <View style={styles.statsRow}>
                  <View style={styles.statItem}>
                    <Ionicons name="flag-outline" size={14} color="#8B92A0" />
                    <Text style={styles.statText}>
                      {proj.completedMilestones}/{proj.totalMilestones} Milestones
                    </Text>
                  </View>

                  <View style={styles.statItem}>
                    <Ionicons name="checkbox-outline" size={14} color="#8B92A0" />
                    <Text style={styles.statText}>
                      {proj.completedTasks}/{proj.totalTasks} Tasks
                    </Text>
                  </View>

                  {proj.targetDate ? (
                    <View style={styles.statItem}>
                      <Ionicons name="calendar-outline" size={14} color="#C2A878" />
                      <Text style={[styles.statText, { color: '#C2A878' }]}>
                        {proj.targetDate.slice(0, 10)}
                      </Text>
                    </View>
                  ) : null}
                </View>

                {/* Card Action Controls */}
                <View style={[styles.cardActions, { justifyContent: 'space-between', alignItems: 'center' }]}>
                  <Text style={{ fontFamily: FONTS.medium, fontSize: 11, color: COLORS.textMuted }}>
                    Tap card to manage milestones
                  </Text>
                  <TouchableOpacity
                    style={[
                      styles.toggleBtn,
                      proj.status === 'completed' && styles.toggleBtnDone
                    ]}
                    onPress={(e) => {
                      e?.stopPropagation?.();
                      toggleProjectStatus(proj.id, proj.status);
                    }}
                  >
                    <Ionicons
                      name={proj.status === 'completed' ? 'checkmark-circle' : 'ellipse-outline'}
                      size={16}
                      color={proj.status === 'completed' ? COLORS.success : '#8B92A0'}
                    />
                    <Text style={[styles.toggleBtnText, proj.status === 'completed' && { color: COLORS.success }]}>
                      {proj.status === 'completed' ? 'Completed' : 'Mark Complete'}
                    </Text>
                  </TouchableOpacity>
                </View>
              </TouchableOpacity>
            );
          })}
        </ScrollView>
      )}

      {/* New Project Modal */}
      <Modal
        visible={modalVisible}
        transparent
        animationType="slide"
        onRequestClose={() => setModalVisible(false)}
      >
        <KeyboardAvoidingView
          style={styles.modalOverlay}
          behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
        >
          <View style={styles.modalCard}>
            <View style={styles.modalHeader}>
              <Text style={styles.modalTitle}>New Project Initiative</Text>
              <TouchableOpacity onPress={() => setModalVisible(false)} hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }}>
                <Ionicons name="close" size={24} color="#8B92A0" />
              </TouchableOpacity>
            </View>

            <Text style={styles.inputLabel}>PROJECT TITLE *</Text>
            <TextInput
              style={styles.modalInput}
              value={newTitle}
              onChangeText={setNewTitle}
              placeholder="e.g. Final Year Thesis or App Launch"
              placeholderTextColor="#5A6070"
            />

            <Text style={styles.inputLabel}>DESCRIPTION</Text>
            <TextInput
              style={[styles.modalInput, { height: 70, textAlignVertical: 'top' }]}
              value={newDesc}
              onChangeText={setNewDesc}
              placeholder="Primary objectives and scope..."
              placeholderTextColor="#5A6070"
              multiline
            />

            <Text style={styles.inputLabel}>TARGET DEADLINE (YYYY-MM-DD)</Text>
            <TextInput
              style={styles.modalInput}
              value={newTargetDate}
              onChangeText={setNewTargetDate}
              placeholder="2026-12-31"
              placeholderTextColor="#5A6070"
            />

            <TouchableOpacity style={styles.createBtn} onPress={handleCreateProject}>
              <Text style={styles.createBtnText}>Create Project</Text>
            </TouchableOpacity>
          </View>
        </KeyboardAvoidingView>
      </Modal>

      {/* Project Detail & Milestones Modal */}
      <Modal
        visible={Boolean(selectedProject)}
        transparent
        animationType="slide"
        onRequestClose={() => setSelectedProjectId(null)}
      >
        <KeyboardAvoidingView
          style={styles.modalOverlay}
          behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
        >
          {selectedProject && (
            <View style={[styles.modalCard, { maxHeight: '85%' }]}>
              <View style={styles.modalHeader}>
                <View style={{ flex: 1, marginRight: 10 }}>
                  <Text style={styles.modalTitle} numberOfLines={2}>{selectedProject.title}</Text>
                  {selectedProject.description ? (
                    <Text style={[styles.projDesc, { marginTop: 2 }]}>{selectedProject.description}</Text>
                  ) : null}
                </View>
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
                  <TouchableOpacity
                    onPress={() => handleDeleteProject(selectedProject)}
                    hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }}
                    accessibilityLabel="Delete project"
                  >
                    <Ionicons name="trash-outline" size={20} color={COLORS.danger} />
                  </TouchableOpacity>
                  <TouchableOpacity
                    onPress={() => setSelectedProjectId(null)}
                    hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }}
                    accessibilityLabel="Close project details"
                  >
                    <Ionicons name="close" size={24} color={COLORS.textSecondary} />
                  </TouchableOpacity>
                </View>
              </View>

              <Text style={styles.inputLabel}>
                MILESTONES ({selectedMilestones.filter(m => m.status === 'completed').length}/{selectedMilestones.length})
              </Text>

              <ScrollView style={{ maxHeight: 240 }} showsVerticalScrollIndicator={false}>
                {selectedMilestones.length === 0 ? (
                  <Text style={[styles.emptySubtitle, { marginVertical: 14 }]}>
                    No milestones yet. Add your first step below!
                  </Text>
                ) : (
                  selectedMilestones.map(ms => {
                    const done = ms.status === 'completed';
                    return (
                      <View
                        key={ms.id}
                        style={{
                          flexDirection: 'row',
                          alignItems: 'center',
                          gap: 10,
                          paddingVertical: 10,
                          borderBottomWidth: 1,
                          borderBottomColor: 'rgba(255,255,255,0.05)'
                        }}
                      >
                        <TouchableOpacity
                          style={{ flexDirection: 'row', alignItems: 'center', flex: 1, gap: 10 }}
                          onPress={() => handleToggleMilestone(ms.id)}
                        >
                          <Ionicons
                            name={done ? 'checkbox' : 'square-outline'}
                            size={20}
                            color={done ? COLORS.success : COLORS.textSecondary}
                          />
                          <Text
                            style={{
                              flex: 1,
                              fontFamily: FONTS.medium,
                              fontSize: 13,
                              color: done ? COLORS.textMuted : COLORS.textPrimary,
                              textDecorationLine: done ? 'line-through' : 'none'
                            }}
                          >
                            {ms.title}
                          </Text>
                        </TouchableOpacity>
                        <TouchableOpacity
                          onPress={() => handleDeleteMilestone(ms.id)}
                          hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
                        >
                          <Ionicons name="close-circle-outline" size={18} color={COLORS.textMuted} />
                        </TouchableOpacity>
                      </View>
                    );
                  })
                )}
              </ScrollView>

              <View style={{ flexDirection: 'row', gap: 8, marginTop: 6 }}>
                <TextInput
                  style={[styles.modalInput, { flex: 1 }]}
                  value={newMilestoneTitle}
                  onChangeText={setNewMilestoneTitle}
                  placeholder="Add milestone (e.g. Finish wireframes)"
                  placeholderTextColor={COLORS.textMuted}
                  returnKeyType="done"
                  onSubmitEditing={handleAddMilestone}
                />
                <TouchableOpacity
                  style={[styles.createBtn, { marginTop: 0, paddingHorizontal: 16, justifyContent: 'center' }]}
                  onPress={handleAddMilestone}
                >
                  <Text style={styles.createBtnText}>Add</Text>
                </TouchableOpacity>
              </View>

              <TouchableOpacity
                style={[
                  styles.toggleBtn,
                  { alignSelf: 'stretch', justifyContent: 'center', marginTop: 4, paddingVertical: 10 },
                  selectedProject.status === 'completed' && styles.toggleBtnDone
                ]}
                onPress={() => toggleProjectStatus(selectedProject.id, selectedProject.status)}
              >
                <Ionicons
                  name={selectedProject.status === 'completed' ? 'checkmark-circle' : 'ellipse-outline'}
                  size={16}
                  color={selectedProject.status === 'completed' ? COLORS.success : COLORS.textSecondary}
                />
                <Text style={[styles.toggleBtnText, selectedProject.status === 'completed' && { color: COLORS.success }]}>
                  {selectedProject.status === 'completed' ? 'Completed — Tap to Reopen' : 'Mark Project Complete'}
                </Text>
              </TouchableOpacity>
            </View>
          )}
        </KeyboardAvoidingView>
      </Modal>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: '#0F1115'
  },
  header: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingHorizontal: 16,
    paddingVertical: 14,
    borderBottomWidth: 1,
    borderBottomColor: 'rgba(255,255,255,0.06)'
  },
  headerTitle: {
    fontFamily: 'PlusJakartaSans_700Bold',
    fontSize: 20,
    color: '#F3F1EC'
  },
  headerSubtitle: {
    fontSize: 12,
    color: '#8B92A0',
    marginTop: 2
  },
  addBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    backgroundColor: '#C2A878',
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: 8
  },
  addBtnText: {
    fontFamily: 'PlusJakartaSans_700Bold',
    fontSize: 12,
    color: '#0F1115'
  },
  filterRow: {
    flexDirection: 'row',
    gap: 8,
    paddingHorizontal: 16,
    paddingVertical: 10
  },
  filterTab: {
    paddingHorizontal: 14,
    paddingVertical: 6,
    borderRadius: 20,
    backgroundColor: 'rgba(255,255,255,0.03)',
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.06)'
  },
  filterTabActive: {
    backgroundColor: 'rgba(194, 168, 120, 0.15)',
    borderColor: '#C2A878'
  },
  filterTabText: {
    fontSize: 12,
    color: '#8B92A0',
    fontFamily: 'PlusJakartaSans_600SemiBold'
  },
  filterTabTextActive: {
    color: '#C2A878'
  },
  scrollList: {
    padding: 16,
    gap: 14
  },
  projectCard: {
    backgroundColor: 'rgba(23, 27, 34, 0.8)',
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.08)',
    borderRadius: 14,
    padding: 16,
    gap: 12
  },
  cardHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'flex-start'
  },
  projTitle: {
    fontFamily: 'PlusJakartaSans_700Bold',
    fontSize: 16,
    color: '#F3F1EC'
  },
  projDesc: {
    fontSize: 12,
    color: '#8B92A0',
    marginTop: 4,
    lineHeight: 16
  },
  healthBadge: {
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 6
  },
  healthText: {
    fontSize: 10,
    fontFamily: 'PlusJakartaSans_700Bold',
    textTransform: 'uppercase'
  },
  progressContainer: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10
  },
  progressTrack: {
    flex: 1,
    height: 6,
    backgroundColor: 'rgba(255,255,255,0.06)',
    borderRadius: 3,
    overflow: 'hidden'
  },
  progressBar: {
    height: '100%',
    backgroundColor: '#C2A878',
    borderRadius: 3
  },
  progressPercent: {
    fontSize: 12,
    fontFamily: 'PlusJakartaSans_700Bold',
    color: '#C2A878',
    width: 36,
    textAlign: 'right'
  },
  statsRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 14,
    paddingTop: 8,
    borderTopWidth: 1,
    borderTopColor: 'rgba(255,255,255,0.04)'
  },
  statItem: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5
  },
  statText: {
    fontSize: 11,
    color: '#8B92A0'
  },
  cardActions: {
    flexDirection: 'row',
    justifyContent: 'flex-end',
    paddingTop: 4
  },
  toggleBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 6,
    backgroundColor: 'rgba(255,255,255,0.03)'
  },
  toggleBtnDone: {
    backgroundColor: 'rgba(16, 185, 129, 0.1)'
  },
  toggleBtnText: {
    fontSize: 11,
    fontFamily: 'PlusJakartaSans_600SemiBold',
    color: '#8B92A0'
  },
  centerContainer: {
    flex: 1,
    justifyContent: 'center',
    alignItems: 'center',
    padding: 32
  },
  emptyTitle: {
    fontFamily: 'PlusJakartaSans_700Bold',
    fontSize: 16,
    color: '#F3F1EC',
    marginTop: 12
  },
  emptySubtitle: {
    fontSize: 12,
    color: '#5A6070',
    textAlign: 'center',
    marginTop: 6
  },
  modalOverlay: {
    flex: 1,
    backgroundColor: 'rgba(0,0,0,0.7)',
    justifyContent: 'center',
    padding: 20
  },
  modalCard: {
    backgroundColor: '#171B22',
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.1)',
    borderRadius: 16,
    padding: 20,
    gap: 10
  },
  modalHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 6
  },
  modalTitle: {
    fontFamily: 'PlusJakartaSans_700Bold',
    fontSize: 18,
    color: '#F3F1EC'
  },
  inputLabel: {
    fontSize: 10,
    fontFamily: 'PlusJakartaSans_700Bold',
    color: '#5A6070',
    letterSpacing: 1
  },
  modalInput: {
    backgroundColor: 'rgba(255,255,255,0.04)',
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.08)',
    borderRadius: 8,
    paddingHorizontal: 12,
    paddingVertical: 8,
    color: '#F3F1EC',
    fontSize: 13
  },
  createBtn: {
    backgroundColor: '#C2A878',
    borderRadius: 8,
    paddingVertical: 12,
    alignItems: 'center',
    marginTop: 8
  },
  createBtnText: {
    fontFamily: 'PlusJakartaSans_700Bold',
    fontSize: 13,
    color: '#0F1115'
  }
});

