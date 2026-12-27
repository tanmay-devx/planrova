import React from 'react';
import { View, Text, TouchableOpacity, StyleSheet } from 'react-native';
import Ionicons from '@expo/vector-icons/Ionicons';

/**
 * Global React Error Boundary for Planrova mobile.
 * Catches unexpected render errors and offers safe recovery instead of a blank screen.
 */
export default class ErrorBoundary extends React.Component {
  constructor(props) {
    super(props);
    this.state = { hasError: false, errorMessage: '' };
  }

  static getDerivedStateFromError(error) {
    return {
      hasError: true,
      errorMessage: error?.message || 'An unexpected display error occurred.'
    };
  }

  componentDidCatch(error, info) {
    console.error('[ErrorBoundary] Uncaught UI error:', error, info?.componentStack || '');
  }

  handleReset = () => {
    this.setState({ hasError: false, errorMessage: '' });
  };

  render() {
    if (this.state.hasError) {
      return (
        <View style={styles.container}>
          <View style={styles.card}>
            <View style={styles.iconCircle}>
              <Ionicons name="alert-circle-outline" size={34} color="#C2A878" />
            </View>
            <Text style={styles.title}>Something went wrong</Text>
            <Text style={styles.message} numberOfLines={4}>
              {this.state.errorMessage}
            </Text>
            <TouchableOpacity style={styles.button} onPress={this.handleReset} activeOpacity={0.85}>
              <Ionicons name="refresh-outline" size={16} color="#0F1115" style={{ marginRight: 6 }} />
              <Text style={styles.buttonText}>Try Again</Text>
            </TouchableOpacity>
          </View>
        </View>
      );
    }

    return this.props.children;
  }
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: '#0F1115',
    justifyContent: 'center',
    alignItems: 'center',
    padding: 24
  },
  card: {
    width: '100%',
    maxWidth: 360,
    backgroundColor: '#171B22',
    borderRadius: 20,
    borderWidth: 1,
    borderColor: 'rgba(194, 168, 120, 0.25)',
    padding: 28,
    alignItems: 'center'
  },
  iconCircle: {
    width: 60,
    height: 60,
    borderRadius: 30,
    backgroundColor: 'rgba(194, 168, 120, 0.12)',
    justifyContent: 'center',
    alignItems: 'center',
    marginBottom: 16
  },
  title: {
    fontSize: 19,
    fontWeight: '700',
    color: '#F3F1EC',
    marginBottom: 8,
    textAlign: 'center'
  },
  message: {
    fontSize: 13,
    color: '#8B92A0',
    textAlign: 'center',
    lineHeight: 19,
    marginBottom: 22
  },
  button: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: '#C2A878',
    paddingVertical: 12,
    paddingHorizontal: 22,
    borderRadius: 12
  },
  buttonText: {
    fontSize: 14,
    fontWeight: '700',
    color: '#0F1115'
  }
});
