import 'package:flutter/material.dart';

/// Shared TurboFetch design tokens for Windows Desktop & Android Mobile Flutter shells.
/// Mirrors the clean white-first light palette and dark mode palette.
class TurboFetchColors {
  // Light theme (Default)
  static const Color lightBackground = Color(0xFFFFFFFF);
  static const Color lightSecondaryBackground = Color(0xFFF9FAFB);
  static const Color lightSurface = Color(0xFFFFFFFF);
  static const Color lightPrimaryText = Color(0xFF111827);
  static const Color lightSecondaryText = Color(0xFF6B7280);
  static const Color lightBorder = Color(0xFFE5E7EB);
  static const Color lightAccent = Color(0xFF2563EB);

  // Dark theme
  static const Color darkBackground = Color(0xFF111827);
  static const Color darkSecondaryBackground = Color(0xFF0B1220);
  static const Color darkSurface = Color(0xFF1F2937);
  static const Color darkPrimaryText = Color(0xFFF9FAFB);
  static const Color darkSecondaryText = Color(0xFF9CA3AF);
  static const Color darkBorder = Color(0xFF374151);
  static const Color darkAccent = Color(0xFF3B82F6);

  // Semantic colors
  static const Color successLight = Color(0xFF16A34A);
  static const Color successDark = Color(0xFF22C55E);
  static const Color warningLight = Color(0xFFD97706);
  static const Color warningDark = Color(0xFFF59E0B);
  static const Color errorLight = Color(0xFFDC2626);
  static const Color errorDark = Color(0xFFF87171);
}

class TurboFetchTheme {
  static ThemeData light() {
    return ThemeData(
      useMaterial3: true,
      brightness: Brightness.light,
      scaffoldBackgroundColor: TurboFetchColors.lightSecondaryBackground,
      colorScheme: const ColorScheme.light(
        primary: TurboFetchColors.lightAccent,
        surface: TurboFetchColors.lightSurface,
        onSurface: TurboFetchColors.lightPrimaryText,
        outline: TurboFetchColors.lightBorder,
        error: TurboFetchColors.errorLight,
      ),
      dividerColor: TurboFetchColors.lightBorder,
      fontFamily: 'Inter',
    );
  }

  static ThemeData dark() {
    return ThemeData(
      useMaterial3: true,
      brightness: Brightness.dark,
      scaffoldBackgroundColor: TurboFetchColors.darkSecondaryBackground,
      colorScheme: const ColorScheme.dark(
        primary: TurboFetchColors.darkAccent,
        surface: TurboFetchColors.darkSurface,
        onSurface: TurboFetchColors.darkPrimaryText,
        outline: TurboFetchColors.darkBorder,
        error: TurboFetchColors.errorDark,
      ),
      dividerColor: TurboFetchColors.darkBorder,
      fontFamily: 'Inter',
    );
  }
}
