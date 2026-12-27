/**
 * mobile/src/screens/AcademicScreen.js
 * Mobile Academic & Professional Workspace Screen for Planrova 2.0 (React Native).
 */

import React, { useState } from 'react';
import {
  StyleSheet,
  Text,
  View,
  ScrollView,
  TouchableOpacity,
  TextInput,
  Modal,
  Alert
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import Ionicons from '@expo/vector-icons/Ionicons';
import { useFirestoreData } from '../hooks/useFirestoreData';
import { ACADEMIC_STORAGE_KEYS, GRADING_SCALE_TYPES } from '../../../shared/domain/academic/academic.types';
import { computeAcademicDashboard } from '../../../shared/domain/academic/academic-dashboard.engine';
import { generateReviewQueue, processFlashcardReview } from '../../../shared/domain/academic/spaced-repetition.engine';
import { simulateMultiSemesterTarget } from '../../../shared/domain/academic/gpa.engine';
import { showToast } from '../utils/toast';
import { COLORS, FONTS } from '../theme';

export default function AcademicScreen({ navigation }) {
  const [courses, setCourses] = useFirestoreData(ACADEMIC_STORAGE_KEYS.COURSES, []);
  const [semesters, setSemesters] = useFirestoreData(ACADEMIC_STORAGE_KEYS.SEMESTERS, []);
  const [topics, setTopics] = useFirestoreData(ACADEMIC_STORAGE_KEYS.SYLLABUS_TOPICS, []);
  const [assessments, setAssessments] = useFirestoreData(ACADEMIC_STORAGE_KEYS.ASSESSMENTS, []);
  const [assignments, setAssignments] = useFirestoreData(ACADEMIC_STORAGE_KEYS.ASSIGNMENTS, []);
  const [flashcards, setFlashcards] = useFirestoreData(ACADEMIC_STORAGE_KEYS.FLASHCARDS, []);

  const [addCourseModalVisible, setAddCourseModalVisible] = useState(false);
  const [newCourseName, setNewCourseName] = useState('');
  const [newCourseCode, setNewCourseCode] = useState('');
  const [newCourseCredits, setNewCourseCredits] = useState('3');

  // Leitner Spaced Repetition Flashcard Player State
  const [flashcardModalVisible, setFlashcardModalVisible] = useState(false);
  const [reviewQueue, setReviewQueue] = useState([]);
  const [currentCardIndex, setCurrentCardIndex] = useState(0);
  const [isCardFlipped, setIsCardFlipped] = useState(false);

  // GPA What-If Target Simulator State (default 10-point CGPA, toggleable to 4.0)
  const [gpaModalVisible, setGpaModalVisible] = useState(false);
  const [gpaScaleType, setGpaScaleType] = useState(GRADING_SCALE_TYPES.POINTS_10);
  const [targetCGPAInput, setTargetCGPAInput] = useState('8.50');
  const [upcomingCreditsInput, setUpcomingCreditsInput] = useState('20');
  const [simulationResult, setSimulationResult] = useState(null);

  const todayStr = new Date().toLocaleDateString('en-CA');
  const activeSemester = semesters.find(s => s.status === 'active') || semesters[0] || { name: 'Current Semester' };

  const dashboard = computeAcademicDashboard({
    semester: activeSemester,
    courses,
    topics,
    assessments,
    assignments,
    flashcards,
    referenceDateStr: todayStr
  });

  const handleAddCourse = () => {
    if (!newCourseName.trim()) {
      Alert.alert('Required', 'Please enter a course name');
      return;
    }

    const newCourse = {
      id: `crs_${Date.now()}_${Math.floor(Math.random() * 1000)}`,
      name: newCourseName.trim(),
      courseCode: newCourseCode.trim().toUpperCase(),
      credits: parseFloat(newCourseCredits) || 3,
      semesterId: activeSemester.id || null,
      color: '#C2A878',
      status: 'active'
    };

    setCourses([...courses, newCourse]);
    setNewCourseName('');
    setNewCourseCode('');
    setNewCourseCredits('3');
    setAddCourseModalVisible(false);
  };

  const handleStartReview = () => {
    const queue = generateReviewQueue({ flashcards, referenceDateStr: todayStr });
    if (!queue || queue.length === 0) {
      Alert.alert('All Caught Up', 'No flashcards are due for review today!');
      return;
    }
    setReviewQueue(queue);
    setCurrentCardIndex(0);
    setIsCardFlipped(false);
    setFlashcardModalVisible(true);
  };

  const handleRateCard = (rating) => {
    const currentCard = reviewQueue[currentCardIndex];
    if (!currentCard) return;

    const { updatedCard } = processFlashcardReview({
      flashcard: currentCard,
      rating,
      todayStr
    });

    const updatedFlashcards = flashcards.map(f => f.id === currentCard.id ? updatedCard : f);
    setFlashcards(updatedFlashcards);

    if (currentCardIndex + 1 < reviewQueue.length) {
      setCurrentCardIndex(currentCardIndex + 1);
      setIsCardFlipped(false);
    } else {
      setFlashcardModalVisible(false);
      showToast('Session complete! Reviewed all due cards', 'success');
    }
  };

  const handleRunGPASimulation = (targetOverride, creditsOverride, scaleOverride) => {
    const activeScale = scaleOverride || gpaScaleType;
    const isTenPoint = activeScale === GRADING_SCALE_TYPES.POINTS_10;
    const currentCGPA = dashboard.semesterSummary.currentSGPA || (isTenPoint ? 7.5 : 3.5);
    const completedCredits = dashboard.semesterSummary.totalCredits || (isTenPoint ? 20 : 15);
    const targetCGPA = parseFloat(targetOverride !== undefined ? targetOverride : targetCGPAInput) || (isTenPoint ? 8.5 : 3.8);
    const upcomingCredits = parseFloat(creditsOverride !== undefined ? creditsOverride : upcomingCreditsInput) || (isTenPoint ? 20 : 15);

    const result = simulateMultiSemesterTarget({
      currentCGPA,
      completedCredits,
      upcomingSemesters: [{ name: 'Upcoming Semester', credits: upcomingCredits }],
      targetCGPA,
      gradingScale: activeScale
    });

    setSimulationResult(result);
  };

  const currentReviewCard = reviewQueue[currentCardIndex];

  return (
    <SafeAreaView style={styles.container} edges={['bottom']}>
      <ScrollView contentContainerStyle={styles.scrollContent}>
        {/* Header — compact single row inside padding (no duplicate stack title overflow) */}
        <View style={styles.headerRow}>
          <View style={{ flex: 1, marginRight: 12 }}>
            <Text style={styles.headerTitle} numberOfLines={1}>
              {activeSemester.name || 'Current Semester'}
            </Text>
            <Text style={styles.headerSubtitle}>
              {courses.length} enrolled course{courses.length === 1 ? '' : 's'}
            </Text>
          </View>
          <TouchableOpacity 
            style={styles.addCourseBtn}
            onPress={() => setAddCourseModalVisible(true)}
            activeOpacity={0.85}
          >
            <Ionicons name="add" size={18} color={COLORS.bg} />
            <Text style={styles.addCourseBtnText}>Add Course</Text>
          </TouchableOpacity>
        </View>

        {/* Metrics Grid */}
        <View style={styles.metricsRow}>
          <TouchableOpacity 
            style={styles.metricCard}
            onPress={() => {
              handleRunGPASimulation();
              setGpaModalVisible(true);
            }}
          >
            <Text style={styles.metricLabel}>Current SGPA</Text>
            <Text style={styles.metricValue}>
              {dashboard.semesterSummary.currentSGPA > 0 ? dashboard.semesterSummary.currentSGPA.toFixed(2) : '—'}
            </Text>
            <Text style={[styles.metricSub, { color: '#C2A878' }]}>Simulate ↗</Text>
          </TouchableOpacity>

          <View style={styles.metricCard}>
            <Text style={styles.metricLabel}>Credits</Text>
            <Text style={styles.metricValue}>{dashboard.semesterSummary.totalCredits}</Text>
            <Text style={styles.metricSub}>{courses.length} courses</Text>
          </View>

          <View style={styles.metricCard}>
            <Text style={styles.metricLabel}>Syllabus</Text>
            <Text style={[styles.metricValue, { color: COLORS.gold }]}>
              {dashboard.semesterSummary.overallSyllabusPercentage}%
            </Text>
            <Text style={styles.metricSub}>Progress</Text>
          </View>
        </View>

        {/* Flashcards Due Prompt */}
        {dashboard.flashcardsSummary.totalDue > 0 && (
          <View style={styles.reviewBanner}>
            <View style={{ flex: 1 }}>
              <Text style={styles.bannerTitle}>Spaced Repetition Due</Text>
              <Text style={styles.bannerSub}>{dashboard.flashcardsSummary.totalDue} card(s) ready for review</Text>
            </View>
            <TouchableOpacity style={styles.reviewBtn} onPress={handleStartReview}>
              <Text style={styles.reviewBtnText}>Review</Text>
            </TouchableOpacity>
          </View>
        )}

        {/* Imminent Exams */}
        {dashboard.upcomingExams.length > 0 && (
          <View style={styles.sectionWrap}>
            <Text style={styles.sectionTitle}>Upcoming Exams</Text>
            {dashboard.upcomingExams.slice(0, 3).map((exam, idx) => (
              <View key={exam.id || idx} style={styles.examCard}>
                <View>
                  <Text style={styles.examName}>{exam.title}</Text>
                  <Text style={styles.examCourse}>{exam.courseName} ({exam.courseCode})</Text>
                </View>
                <View style={{ alignItems: 'flex-end' }}>
                  <Text style={[styles.examDays, { color: exam.daysRemaining <= 3 ? COLORS.danger : COLORS.warning }]}>
                    {exam.daysRemaining === 0 ? 'Today!' : `${exam.daysRemaining}d left`}
                  </Text>
                  <Text style={styles.examDate}>{exam.examDate || exam.dueDate}</Text>
                </View>
              </View>
            ))}
          </View>
        )}

        {/* Course Cards */}
        <View style={styles.sectionWrap}>
          <Text style={styles.sectionTitle}>Enrolled Courses ({courses.length})</Text>
          {courses.length === 0 ? (
            <View style={styles.emptyWrap}>
              <Text style={styles.emptyText}>No courses enrolled. Tap "Add Course" above to begin.</Text>
            </View>
          ) : (
            courses.map((course, idx) => {
              const cTopics = topics.filter(t => t && String(t.courseId) === String(course.id));
              const masteredCount = cTopics.filter(t => t.completed || t.masteryLevel === 'mastered').length;
              const pct = cTopics.length > 0 ? Math.round((masteredCount / cTopics.length) * 100) : 0;

              return (
                <View key={course.id || idx} style={styles.courseCard}>
                  <View style={[styles.colorBar, { backgroundColor: course.color || '#C2A878' }]} />
                  <View style={styles.courseHeader}>
                    <View>
                      <Text style={styles.courseCode}>{course.courseCode || 'COURSE'} • {course.credits} Credits</Text>
                      <Text style={styles.courseName}>{course.name || course.title}</Text>
                    </View>
                  </View>

                  {/* Syllabus Progress Bar */}
                  <View style={styles.progressContainer}>
                    <View style={styles.progressLabelRow}>
                      <Text style={styles.progressLabel}>Syllabus Mastered</Text>
                      <Text style={styles.progressPct}>{pct}% ({masteredCount}/{cTopics.length})</Text>
                    </View>
                    <View style={styles.progressBarBg}>
                      <View style={[styles.progressBarFill, { width: `${pct}%`, backgroundColor: course.color || '#C2A878' }]} />
                    </View>
                  </View>
                </View>
              );
            })
          )}
        </View>
      </ScrollView>

      {/* Add Course Modal */}
      <Modal
        visible={addCourseModalVisible}
        transparent
        animationType="slide"
        onRequestClose={() => setAddCourseModalVisible(false)}
      >
        <View style={styles.modalOverlay}>
          <View style={styles.modalContent}>
            <Text style={styles.modalTitle}>Add Course</Text>
            
            <Text style={styles.inputLabel}>Course Name</Text>
            <TextInput
              style={styles.modalInput}
              placeholder="e.g. Operating Systems"
              placeholderTextColor="#5A6070"
              value={newCourseName}
              onChangeText={setNewCourseName}
            />

            <Text style={styles.inputLabel}>Course Code</Text>
            <TextInput
              style={styles.modalInput}
              placeholder="e.g. CS 301"
              placeholderTextColor="#5A6070"
              value={newCourseCode}
              onChangeText={setNewCourseCode}
            />

            <Text style={styles.inputLabel}>Credits</Text>
            <TextInput
              style={styles.modalInput}
              keyboardType="numeric"
              value={newCourseCredits}
              onChangeText={setNewCourseCredits}
            />

            <View style={styles.modalBtnRow}>
              <TouchableOpacity 
                style={styles.modalCancelBtn}
                onPress={() => setAddCourseModalVisible(false)}
              >
                <Text style={styles.modalCancelBtnText}>Cancel</Text>
              </TouchableOpacity>
              <TouchableOpacity 
                style={styles.modalSaveBtn}
                onPress={handleAddCourse}
              >
                <Text style={styles.modalSaveBtnText}>Save</Text>
              </TouchableOpacity>
            </View>
          </View>
        </View>
      </Modal>

      {/* Interactive Leitner Spaced Repetition Player Modal */}
      <Modal
        visible={flashcardModalVisible}
        transparent={true}
        animationType="slide"
        onRequestClose={() => setFlashcardModalVisible(false)}
      >
        <View style={styles.modalOverlay}>
          <View style={[styles.modalContent, { maxHeight: '85%' }]}>
            <View style={styles.reviewModalHeader}>
              <View>
                <Text style={styles.modalTitle}>Flashcard Review</Text>
                <Text style={styles.cardProgressText}>
                  Card {currentCardIndex + 1} of {reviewQueue.length} • Box {currentReviewCard?.box || 1}
                </Text>
              </View>
              <TouchableOpacity onPress={() => setFlashcardModalVisible(false)}>
                <Ionicons name="close" size={24} color="#8B92A0" />
              </TouchableOpacity>
            </View>

            {currentReviewCard ? (
              <View style={styles.flashcardContainer}>
                <TouchableOpacity 
                  style={[styles.flashcardBox, isCardFlipped && styles.flashcardBoxFlipped]}
                  activeOpacity={0.8}
                  onPress={() => setIsCardFlipped(!isCardFlipped)}
                >
                  <Text style={styles.cardSideLabel}>{isCardFlipped ? 'ANSWER' : 'QUESTION (TAP TO FLIP)'}</Text>
                  <Text style={styles.cardContentText}>
                    {isCardFlipped ? (currentReviewCard.back || currentReviewCard.answer) : (currentReviewCard.front || currentReviewCard.question)}
                  </Text>
                  {currentReviewCard.courseName && (
                    <Text style={styles.cardCourseLabel}>{currentReviewCard.courseName}</Text>
                  )}
                </TouchableOpacity>

                {isCardFlipped ? (
                  <View style={styles.ratingBtnGrid}>
                    <TouchableOpacity style={[styles.ratingBtn, { backgroundColor: '#ef4444' }]} onPress={() => handleRateCard('again')}>
                      <Text style={styles.ratingBtnText}>Again (Box 1)</Text>
                    </TouchableOpacity>
                    <TouchableOpacity style={[styles.ratingBtn, { backgroundColor: '#f59e0b' }]} onPress={() => handleRateCard('hard')}>
                      <Text style={styles.ratingBtnText}>Hard</Text>
                    </TouchableOpacity>
                    <TouchableOpacity style={[styles.ratingBtn, { backgroundColor: '#10b981' }]} onPress={() => handleRateCard('good')}>
                      <Text style={styles.ratingBtnText}>Good (+1)</Text>
                    </TouchableOpacity>
                    <TouchableOpacity style={[styles.ratingBtn, { backgroundColor: '#3b82f6' }]} onPress={() => handleRateCard('easy')}>
                      <Text style={styles.ratingBtnText}>Easy (+1)</Text>
                    </TouchableOpacity>
                  </View>
                ) : (
                  <TouchableOpacity style={styles.flipBtn} onPress={() => setIsCardFlipped(true)}>
                    <Text style={styles.flipBtnText}>Show Answer</Text>
                  </TouchableOpacity>
                )}
              </View>
            ) : (
              <Text style={styles.emptyText}>No cards available.</Text>
            )}
          </View>
        </View>
      </Modal>

      {/* GPA What-If Target Simulator Modal */}
      <Modal
        visible={gpaModalVisible}
        transparent={true}
        animationType="slide"
        onRequestClose={() => setGpaModalVisible(false)}
      >
        <View style={styles.modalOverlay}>
          <View style={styles.modalContent}>
            <View style={styles.reviewModalHeader}>
              <Text style={styles.modalTitle}>GPA What-If Simulator</Text>
              <TouchableOpacity onPress={() => setGpaModalVisible(false)}>
                <Ionicons name="close" size={24} color={COLORS.textSecondary} />
              </TouchableOpacity>
            </View>

            <View style={{ flexDirection: 'row', gap: 8, marginBottom: 14 }}>
              {[
                { id: GRADING_SCALE_TYPES.POINTS_10, label: '10.0 CGPA', defaultTarget: '8.50' },
                { id: GRADING_SCALE_TYPES.LETTER_4_0, label: '4.0 GPA', defaultTarget: '3.80' }
              ].map((opt) => {
                const active = gpaScaleType === opt.id;
                return (
                  <TouchableOpacity
                    key={opt.id}
                    style={{
                      flex: 1,
                      paddingVertical: 8,
                      borderRadius: 10,
                      alignItems: 'center',
                      borderWidth: 1,
                      backgroundColor: active ? COLORS.goldSoft : COLORS.bg,
                      borderColor: active ? COLORS.gold : COLORS.border
                    }}
                    onPress={() => {
                      setGpaScaleType(opt.id);
                      setTargetCGPAInput(opt.defaultTarget);
                      handleRunGPASimulation(opt.defaultTarget, upcomingCreditsInput, opt.id);
                    }}
                  >
                    <Text style={{ fontFamily: FONTS.bold, fontSize: 12, color: active ? COLORS.gold : COLORS.textSecondary }}>
                      {opt.label}
                    </Text>
                  </TouchableOpacity>
                );
              })}
            </View>

            <Text style={styles.inputLabel}>Target CGPA</Text>
            <TextInput
              style={styles.modalInput}
              keyboardType="numeric"
              value={targetCGPAInput}
              onChangeText={(val) => {
                setTargetCGPAInput(val);
                handleRunGPASimulation(val, upcomingCreditsInput);
              }}
            />

            <Text style={styles.inputLabel}>Upcoming Semester Credits</Text>
            <TextInput
              style={styles.modalInput}
              keyboardType="numeric"
              value={upcomingCreditsInput}
              onChangeText={(val) => {
                setUpcomingCreditsInput(val);
                handleRunGPASimulation(targetCGPAInput, val);
              }}
            />

            {simulationResult && (
              <View style={styles.simResultCard}>
                <Text style={styles.simResultLabel}>Required Upcoming SGPA:</Text>
                <Text style={[styles.simResultValue, { color: simulationResult.isFeasible ? COLORS.success : COLORS.danger }]}>
                  {simulationResult.requiredSGPA !== null ? simulationResult.requiredSGPA.toFixed(2) : 'N/A'}
                </Text>
                <Text style={[styles.simBadge, { color: simulationResult.isFeasible ? COLORS.success : COLORS.danger }]}>
                  {simulationResult.isFeasible
                    ? '✓ Feasible Target'
                    : `⚠ Exceeds Scale Maximum (${gpaScaleType === GRADING_SCALE_TYPES.POINTS_10 ? '10.0' : '4.0'})`}
                </Text>
              </View>
            )}

            <TouchableOpacity 
              style={[styles.modalSaveBtn, { marginTop: 16 }]}
              onPress={() => setGpaModalVisible(false)}
            >
              <Text style={styles.modalSaveBtnText}>Close</Text>
            </TouchableOpacity>
          </View>
        </View>
      </Modal>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: '#0F1115'
  },
  scrollContent: {
    padding: 20
  },
  headerRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 20
  },
  headerTitle: {
    fontFamily: FONTS.bold,
    fontSize: 22,
    color: COLORS.gold
  },
  headerSubtitle: {
    fontFamily: FONTS.medium,
    fontSize: 12,
    color: COLORS.textSecondary,
    marginTop: 2
  },
  addCourseBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    backgroundColor: COLORS.gold,
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: 10
  },
  addCourseBtnText: {
    fontFamily: FONTS.bold,
    fontSize: 12,
    color: COLORS.bg
  },
  metricsRow: {
    flexDirection: 'row',
    gap: 12,
    marginBottom: 20
  },
  metricCard: {
    flex: 1,
    backgroundColor: 'rgba(255,255,255,0.03)',
    borderColor: 'rgba(255,255,255,0.08)',
    borderWidth: 1,
    borderRadius: 12,
    padding: 12
  },
  metricLabel: {
    fontSize: 10,
    textTransform: 'uppercase',
    fontFamily: 'PlusJakartaSans_700Bold',
    color: '#8B92A0'
  },
  metricValue: {
    fontSize: 20,
    fontFamily: 'PlusJakartaSans_700Bold',
    color: '#C2A878',
    marginVertical: 4
  },
  metricSub: {
    fontSize: 10,
    color: '#5A6070'
  },
  reviewBanner: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    backgroundColor: 'rgba(16, 185, 129, 0.1)',
    borderColor: 'rgba(16, 185, 129, 0.25)',
    borderWidth: 1,
    borderRadius: 12,
    padding: 14,
    marginBottom: 20
  },
  bannerTitle: {
    fontSize: 13,
    fontFamily: 'PlusJakartaSans_700Bold',
    color: '#10b981'
  },
  bannerSub: {
    fontSize: 11,
    color: '#8B92A0',
    marginTop: 2
  },
  reviewBtn: {
    backgroundColor: '#10b981',
    paddingHorizontal: 14,
    paddingVertical: 6,
    borderRadius: 6
  },
  reviewBtnText: {
    fontSize: 12,
    fontFamily: 'PlusJakartaSans_700Bold',
    color: '#000'
  },
  sectionWrap: {
    marginBottom: 24
  },
  sectionTitle: {
    fontSize: 15,
    fontFamily: 'PlusJakartaSans_700Bold',
    color: '#fff',
    marginBottom: 12
  },
  examCard: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    backgroundColor: 'rgba(255,255,255,0.03)',
    borderColor: 'rgba(255,255,255,0.08)',
    borderWidth: 1,
    borderRadius: 12,
    padding: 14,
    marginBottom: 8
  },
  examName: {
    fontSize: 13,
    fontFamily: 'PlusJakartaSans_700Bold',
    color: '#fff'
  },
  examCourse: {
    fontSize: 11,
    color: '#8B92A0',
    marginTop: 2
  },
  examDays: {
    fontSize: 13,
    fontFamily: 'PlusJakartaSans_700Bold'
  },
  examDate: {
    fontSize: 10,
    color: '#5A6070',
    marginTop: 2
  },
  courseCard: {
    backgroundColor: 'rgba(255,255,255,0.03)',
    borderColor: 'rgba(255,255,255,0.08)',
    borderWidth: 1,
    borderRadius: 14,
    padding: 16,
    marginBottom: 12,
    position: 'relative',
    overflow: 'hidden'
  },
  colorBar: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    height: 3
  },
  courseHeader: {
    marginBottom: 12
  },
  courseCode: {
    fontSize: 10,
    fontFamily: 'PlusJakartaSans_700Bold',
    textTransform: 'uppercase',
    color: '#C2A878'
  },
  courseName: {
    fontSize: 15,
    fontFamily: 'PlusJakartaSans_700Bold',
    color: '#fff',
    marginTop: 2
  },
  progressContainer: {
    marginTop: 6
  },
  progressLabelRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    marginBottom: 4
  },
  progressLabel: {
    fontSize: 10,
    color: '#8B92A0'
  },
  progressPct: {
    fontSize: 10,
    fontFamily: 'PlusJakartaSans_700Bold',
    color: '#fff'
  },
  progressBarBg: {
    height: 4,
    backgroundColor: 'rgba(255,255,255,0.06)',
    borderRadius: 2,
    overflow: 'hidden'
  },
  progressBarFill: {
    height: '100%',
    borderRadius: 2
  },
  emptyWrap: {
    padding: 30,
    alignItems: 'center',
    backgroundColor: 'rgba(255,255,255,0.02)',
    borderRadius: 12
  },
  emptyText: {
    fontSize: 12,
    color: '#8B92A0',
    textAlign: 'center'
  },
  modalOverlay: {
    flex: 1,
    backgroundColor: 'rgba(0,0,0,0.8)',
    justifyContent: 'center',
    alignItems: 'center',
    padding: 20
  },
  modalContent: {
    width: '100%',
    backgroundColor: '#181512',
    borderColor: 'rgba(194,168,120,0.25)',
    borderWidth: 1,
    borderRadius: 16,
    padding: 20
  },
  modalTitle: {
    fontSize: 16,
    fontFamily: 'PlusJakartaSans_700Bold',
    color: '#C2A878',
    marginBottom: 14
  },
  inputLabel: {
    fontSize: 10,
    textTransform: 'uppercase',
    color: '#8B92A0',
    fontFamily: 'PlusJakartaSans_700Bold',
    marginBottom: 4
  },
  modalInput: {
    backgroundColor: 'rgba(255,255,255,0.05)',
    borderColor: 'rgba(255,255,255,0.1)',
    borderWidth: 1,
    borderRadius: 8,
    padding: 10,
    color: '#fff',
    fontSize: 13,
    marginBottom: 12
  },
  modalBtnRow: {
    flexDirection: 'row',
    justifyContent: 'flex-end',
    gap: 10,
    marginTop: 8
  },
  modalCancelBtn: {
    paddingHorizontal: 14,
    paddingVertical: 8,
    borderRadius: 8,
    backgroundColor: 'rgba(255,255,255,0.05)'
  },
  modalCancelBtnText: {
    color: '#fff',
    fontSize: 12,
    fontFamily: 'PlusJakartaSans_600SemiBold'
  },
  modalSaveBtn: {
    paddingHorizontal: 18,
    paddingVertical: 8,
    borderRadius: 8,
    backgroundColor: '#C2A878'
  },
  modalSaveBtnText: {
    color: '#000',
    fontSize: 12,
    fontFamily: 'PlusJakartaSans_700Bold'
  },
  reviewModalHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 16
  },
  cardProgressText: {
    fontSize: 11,
    color: '#8B92A0',
    marginTop: 2
  },
  flashcardContainer: {
    marginTop: 8
  },
  flashcardBox: {
    minHeight: 180,
    backgroundColor: '#1E232A',
    borderColor: 'rgba(194, 168, 120, 0.3)',
    borderWidth: 1.5,
    borderRadius: 14,
    padding: 20,
    justifyContent: 'center',
    alignItems: 'center',
    marginBottom: 20
  },
  flashcardBoxFlipped: {
    borderColor: '#10b981',
    backgroundColor: '#16222F'
  },
  cardSideLabel: {
    fontSize: 10,
    fontFamily: 'PlusJakartaSans_700Bold',
    letterSpacing: 1,
    color: '#C2A878',
    marginBottom: 12
  },
  cardContentText: {
    fontSize: 16,
    fontFamily: 'PlusJakartaSans_600SemiBold',
    color: '#fff',
    textAlign: 'center',
    lineHeight: 24
  },
  cardCourseLabel: {
    fontSize: 10,
    color: '#8B92A0',
    marginTop: 14
  },
  flipBtn: {
    backgroundColor: 'rgba(194, 168, 120, 0.15)',
    borderColor: '#C2A878',
    borderWidth: 1,
    borderRadius: 10,
    paddingVertical: 12,
    alignItems: 'center'
  },
  flipBtnText: {
    fontSize: 13,
    fontFamily: 'PlusJakartaSans_700Bold',
    color: '#C2A878'
  },
  ratingBtnGrid: {
    flexDirection: 'row',
    gap: 8,
    justifyContent: 'space-between'
  },
  ratingBtn: {
    flex: 1,
    paddingVertical: 10,
    borderRadius: 8,
    alignItems: 'center'
  },
  ratingBtnText: {
    fontSize: 11,
    fontFamily: 'PlusJakartaSans_700Bold',
    color: '#fff'
  },
  simResultCard: {
    backgroundColor: 'rgba(255, 255, 255, 0.04)',
    borderColor: 'rgba(255, 255, 255, 0.08)',
    borderWidth: 1,
    borderRadius: 10,
    padding: 14,
    marginTop: 8,
    alignItems: 'center'
  },
  simResultLabel: {
    fontSize: 11,
    color: '#8B92A0',
    textTransform: 'uppercase',
    fontFamily: 'PlusJakartaSans_600SemiBold'
  },
  simResultValue: {
    fontSize: 26,
    fontFamily: 'PlusJakartaSans_700Bold',
    marginVertical: 4
  },
  simBadge: {
    fontSize: 11,
    fontFamily: 'PlusJakartaSans_700Bold'
  }
});

