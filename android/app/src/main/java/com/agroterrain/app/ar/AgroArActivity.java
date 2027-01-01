package com.agroterrain.app.ar;

import android.Manifest;
import android.app.Activity;
import android.content.Context;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.graphics.Color;
import android.graphics.Typeface;
import android.graphics.drawable.GradientDrawable;
import android.opengl.GLES20;
import android.opengl.GLSurfaceView;
import android.os.Build;
import android.os.Bundle;
import android.os.VibrationEffect;
import android.os.Vibrator;
import android.util.TypedValue;
import android.view.Display;
import android.view.Gravity;
import android.view.Surface;
import android.view.View;
import android.view.ViewGroup;
import android.view.WindowManager;
import android.widget.Button;
import android.widget.FrameLayout;
import android.widget.LinearLayout;
import android.widget.TextView;
import com.google.ar.core.Anchor;
import com.google.ar.core.ArCoreApk;
import com.google.ar.core.Camera;
import com.google.ar.core.Config;
import com.google.ar.core.Frame;
import com.google.ar.core.HitResult;
import com.google.ar.core.Plane;
import com.google.ar.core.Point;
import com.google.ar.core.Pose;
import com.google.ar.core.Session;
import com.google.ar.core.Trackable;
import com.google.ar.core.TrackingState;
import com.google.ar.core.exceptions.CameraNotAvailableException;
import com.google.ar.core.exceptions.UnavailableApkTooOldException;
import com.google.ar.core.exceptions.UnavailableArcoreNotInstalledException;
import com.google.ar.core.exceptions.UnavailableDeviceNotCompatibleException;
import com.google.ar.core.exceptions.UnavailableSdkTooOldException;
import com.google.ar.core.exceptions.UnavailableUserDeclinedInstallationException;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import javax.microedition.khronos.egl.EGLConfig;
import javax.microedition.khronos.opengles.GL10;
import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

/**
 * Actividad nativa ARCore 6DoF en Java puro.
 * Implementa separación estricta en 2 Modos (SETUP vs WALK con candado),
 * anclaje físico 1:1 (P1 -> P2), escaneo 3D de N esquinas en montaña (X, Y, Z)
 * y replanteo con proyección bloqueada al suelo a 60 FPS.
 */
public class AgroArActivity extends Activity implements GLSurfaceView.Renderer {
    public static final String EXTRA_CONFIG_JSON = "agro_ar_config_json";
    public static final String EXTRA_RESULT_JSON = "agro_ar_result_json";
    public static final String EXTRA_ERROR_MSG = "agro_ar_error_msg";
    private static final int CAMERA_PERMISSION_CODE = 4401;

    private enum UiMode { SETUP, WALK }
    private enum SetupTab { ALIGN_PLOT, SCAN_CORNERS }
    private enum PendingGlCommand { NONE, SET_P1, SET_P2, CAPTURE_CORNER, LEVEL_FLOOR }

    private static class AnchoredCorner {
        final int index;
        final String id;
        Anchor anchor;
        float fallbackX;
        float fallbackY;
        float fallbackZ;

        AnchoredCorner(int index, String id, Anchor anchor, float x, float y, float z) {
            this.index = index;
            this.id = id;
            this.anchor = anchor;
            this.fallbackX = x;
            this.fallbackY = y;
            this.fallbackZ = z;
        }
    }

    // Motor GL / ARCore
    private GLSurfaceView glSurfaceView;
    private ArProjectionOverlayView overlayView;
    private final BackgroundRenderer backgroundRenderer = new BackgroundRenderer();
    private Session arSession;
    private boolean userRequestedInstall = true;
    private boolean viewportChanged = false;
    private int viewportWidth = 1;
    private int viewportHeight = 1;

    // Estado del diseño cargado desde React
    private final Object dataLock = new Object();
    private String plotName = "Lote";
    private final List<ArProjectionOverlayView.TargetPoint> targets = new ArrayList<>();
    private final List<ArProjectionOverlayView.PerimeterPoint> perimeter = new ArrayList<>();
    private final List<ArProjectionOverlayView.WireSpan> wires = new ArrayList<>();
    private final Map<String, String> updatedStatuses = new HashMap<>();

    // Estado de anclaje 6DoF (tocado en hilo GL bajo dataLock)
    private Anchor pendingP1Anchor = null;
    private Anchor lotAnchor = null;
    private final float[] anchorPosCache = new float[3];
    private final float[] pendingP1PosCache = new float[3];
    private float yawRad = 0f;
    private boolean mirrorSide = false;
    private float floorOffsetY = 0f;
    private float cameraHeightMeters = 1.60f;
    private final List<AnchoredCorner> scannedCorners = new ArrayList<>();
    private List<ArProjectionOverlayView.CapturedCorner3D> appliedCornersResult = null;
    private int desiredCornerCount = 4; // 0 = Libre

    // Modos UI y filtros
    private volatile UiMode uiMode = UiMode.SETUP;
    private volatile SetupTab setupTab = SetupTab.ALIGN_PLOT;
    private volatile boolean showPosts3d = true;
    private volatile boolean highContrast = false;
    private volatile String filterMode = "all"; // "all" | "posts" | "plants"
    private volatile PendingGlCommand pendingGlCommand = PendingGlCommand.NONE;

    // Telemetría compartida GL -> UI
    private volatile String nearestTargetId = null;
    private volatile String nearestTargetLabel = "Sin puntos pendientes";
    private volatile float nearestDistM = Float.MAX_VALUE;
    private volatile float nearestTurnDeg = 0f;
    private volatile boolean isTrackingOk = false;
    private volatile boolean isPlaneDetected = false;
    private volatile float lastMeasuredDeltaY = 0f;
    private long lastHudUpdateMs = 0L;
    private long unlockArmUntilMs = 0L;

    // Vistas de la interfaz nativa
    private LinearLayout setupTopBar;
    private LinearLayout setupBottomSheet;
    private LinearLayout setupAlignPane;
    private LinearLayout setupCornersPane;
    private LinearLayout walkTopPill;
    private LinearLayout walkBottomBar;

    private TextView txtSetupStatus;
    private TextView txtAlignHint;
    private TextView txtCornersProgress;
    private TextView txtCamHeight;
    private TextView txtToast;
    private TextView txtWalkTarget;
    private TextView txtWalkDistance;
    private TextView txtWalkProgress;

    private Button btnTabAlign;
    private Button btnTabCorners;
    private Button btnSetP1;
    private Button btnSetP2;
    private Button btnMirror;
    private Button btnCaptureCorner;
    private Button btnUndoCorner;
    private Button btnApplyCorners;
    private Button btnLockAndWalk;
    private Button btnSetupContrast;
    private Button btnSetupSaveExit;

    private Button btnWalkFilter;
    private Button btnWalkPosts3d;
    private Button btnWalkContrast;
    private Button btnWalkUnlock;
    private Button btnWalkSaveExit;
    private Button btnLevelFloor;
    private Button btnMarkDone;
    private final List<Button> cornerCountButtons = new ArrayList<>();

    private float density = 1f;

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
        density = getResources().getDisplayMetrics().density;

        parseConfigJson(getIntent().getStringExtra(EXTRA_CONFIG_JSON));
        buildUi();
        syncUiVisibility();
        applyUiTheme();
    }

    private void parseConfigJson(String jsonStr) {
        if (jsonStr == null || jsonStr.isEmpty()) return;
        try {
            JSONObject root = new JSONObject(jsonStr);
            plotName = root.optString("plotName", "Lote");
            double camH = root.optDouble("cameraHeightMeters", 1.60);
            cameraHeightMeters = (float) Math.max(1.0, Math.min(2.2, camH));
            String initialTab = root.optString("initialTab", "align");
            if ("corners".equals(initialTab)) {
                setupTab = SetupTab.SCAN_CORNERS;
            }

            JSONArray arrTargets = root.optJSONArray("targets");
            if (arrTargets != null) {
                for (int i = 0; i < arrTargets.length(); i++) {
                    JSONObject o = arrTargets.optJSONObject(i);
                    if (o == null) continue;
                    ArProjectionOverlayView.TargetPoint tp = new ArProjectionOverlayView.TargetPoint();
                    tp.id = o.optString("id", "T-" + (i + 1));
                    tp.kind = o.optString("kind", "plant");
                    tp.localX = (float) o.optDouble("localX", 0.0);
                    tp.localZ = (float) o.optDouble("localZ", 0.0);
                    tp.terrainY = (float) o.optDouble("terrainY", 0.0);
                    tp.height = (float) o.optDouble("height", 0.0);
                    tp.label = o.optString("label", tp.id);
                    tp.status = o.optString("status", "pending");
                    targets.add(tp);
                }
            }

            JSONArray arrPoly = root.optJSONArray("polygon");
            if (arrPoly != null) {
                for (int i = 0; i < arrPoly.length(); i++) {
                    JSONObject o = arrPoly.optJSONObject(i);
                    if (o == null) continue;
                    ArProjectionOverlayView.PerimeterPoint pp = new ArProjectionOverlayView.PerimeterPoint();
                    pp.id = o.optString("id", "P" + (i + 1));
                    pp.localX = (float) o.optDouble("localX", 0.0);
                    pp.localZ = (float) o.optDouble("localZ", 0.0);
                    pp.terrainY = (float) o.optDouble("terrainY", 0.0);
                    perimeter.add(pp);
                }
            }

            JSONArray arrWires = root.optJSONArray("wires");
            if (arrWires != null) {
                for (int i = 0; i < arrWires.length(); i++) {
                    JSONObject o = arrWires.optJSONObject(i);
                    if (o == null) continue;
                    ArProjectionOverlayView.WireSpan ws = new ArProjectionOverlayView.WireSpan();
                    ws.fromX = (float) o.optDouble("fromX", 0.0);
                    ws.fromZ = (float) o.optDouble("fromZ", 0.0);
                    ws.fromTerrainY = (float) o.optDouble("fromTerrainY", 0.0);
                    ws.fromRoofH = (float) o.optDouble("fromRoofH", 2.0);
                    ws.toX = (float) o.optDouble("toX", 0.0);
                    ws.toZ = (float) o.optDouble("toZ", 0.0);
                    ws.toTerrainY = (float) o.optDouble("toTerrainY", 0.0);
                    ws.toRoofH = (float) o.optDouble("toRoofH", 2.0);
                    ws.isPrimary = o.optBoolean("isPrimary", true);
                    wires.add(ws);
                }
            }
        } catch (JSONException ignored) {
            // Mantener valores por defecto si el JSON vino incompleto
        }
    }

    private int dp(int value) {
        return Math.round(value * density);
    }

    private GradientDrawable roundedBox(int fillColor, int strokeColor, int strokeDp, int radiusDp) {
        GradientDrawable gd = new GradientDrawable();
        gd.setColor(fillColor);
        gd.setCornerRadius(dp(radiusDp));
        if (strokeDp > 0) {
            gd.setStroke(dp(strokeDp), strokeColor);
        }
        return gd;
    }

    private Button makeButton(String text, int bgColor, int textColor, int borderColor, int minHeightDp) {
        Button b = new Button(this);
        b.setText(text);
        b.setAllCaps(false);
        b.setTextColor(textColor);
        b.setTextSize(TypedValue.COMPLEX_UNIT_SP, 12.5f);
        b.setTypeface(Typeface.SANS_SERIF, Typeface.BOLD);
        b.setBackground(roundedBox(bgColor, borderColor, 1, 6));
        b.setPadding(dp(10), dp(6), dp(10), dp(6));
        b.setMinimumHeight(dp(minHeightDp));
        b.setMinHeight(dp(minHeightDp));
        return b;
    }

    private void buildUi() {
        FrameLayout root = new FrameLayout(this);
        root.setBackgroundColor(Color.BLACK);

        // 1. GLSurfaceView para la cámara real de ARCore
        glSurfaceView = new GLSurfaceView(this);
        glSurfaceView.setPreserveEGLContextOnPause(true);
        glSurfaceView.setEGLContextClientVersion(2);
        glSurfaceView.setEGLConfigChooser(8, 8, 8, 8, 16, 0);
        glSurfaceView.setRenderer(this);
        glSurfaceView.setRenderMode(GLSurfaceView.RENDERMODE_CONTINUOUSLY);
        root.addView(glSurfaceView, new FrameLayout.LayoutParams(
            ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT
        ));

        // 2. Canvas transparente 60 FPS bloqueado en 6DoF
        overlayView = new ArProjectionOverlayView(this);
        overlayView.setSceneGeometry(targets, perimeter, wires);
        root.addView(overlayView, new FrameLayout.LayoutParams(
            ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT
        ));

        // 3. Contenedor de controles nativos (Modo Ajuste y Modo Caminar)
        FrameLayout hudContainer = new FrameLayout(this);
        hudContainer.setPadding(dp(12), dp(28), dp(12), dp(16));
        root.addView(hudContainer, new FrameLayout.LayoutParams(
            ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT
        ));

        // Toast discreto en la zona media-superior
        txtToast = new TextView(this);
        txtToast.setTextColor(Color.WHITE);
        txtToast.setTextSize(TypedValue.COMPLEX_UNIT_SP, 12f);
        txtToast.setTypeface(Typeface.MONOSPACE);
        txtToast.setPadding(dp(12), dp(7), dp(12), dp(7));
        txtToast.setBackground(roundedBox(Color.argb(235, 24, 26, 23), Color.parseColor("#3B8C57"), 1, 6));
        txtToast.setVisibility(View.GONE);
        FrameLayout.LayoutParams toastLp = new FrameLayout.LayoutParams(
            ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT, Gravity.TOP | Gravity.CENTER_HORIZONTAL
        );
        toastLp.topMargin = dp(76);
        hudContainer.addView(txtToast, toastLp);

        // ============================================================
        // ESTADO A — MODO AJUSTE (SETUP)
        // ============================================================
        setupTopBar = new LinearLayout(this);
        setupTopBar.setOrientation(LinearLayout.HORIZONTAL);
        setupTopBar.setGravity(Gravity.CENTER_VERTICAL);
        setupTopBar.setPadding(dp(10), dp(8), dp(10), dp(8));

        txtSetupStatus = new TextView(this);
        txtSetupStatus.setText("ARCore 6DoF · Buscando textura en el suelo...");
        txtSetupStatus.setTextSize(TypedValue.COMPLEX_UNIT_SP, 12f);
        txtSetupStatus.setTypeface(Typeface.MONOSPACE);
        LinearLayout.LayoutParams statusLp = new LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f);
        setupTopBar.addView(txtSetupStatus, statusLp);

        btnSetupContrast = makeButton("Sol", Color.parseColor("#222623"), Color.parseColor("#ECEEEB"), Color.parseColor("#3C423D"), 34);
        LinearLayout.LayoutParams smallBtnLp = new LinearLayout.LayoutParams(ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT);
        smallBtnLp.leftMargin = dp(6);
        btnSetupContrast.setOnClickListener(v -> toggleHighContrast());
        setupTopBar.addView(btnSetupContrast, smallBtnLp);

        btnSetupSaveExit = makeButton("Guardar y Volver", Color.parseColor("#222623"), Color.parseColor("#ECEEEB"), Color.parseColor("#3C423D"), 34);
        btnSetupSaveExit.setOnClickListener(v -> finishAndReturnResult());
        setupTopBar.addView(btnSetupSaveExit, smallBtnLp);

        hudContainer.addView(setupTopBar, new FrameLayout.LayoutParams(
            ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT, Gravity.TOP
        ));

        // Panel inferior de calibración (2 pestañas)
        setupBottomSheet = new LinearLayout(this);
        setupBottomSheet.setOrientation(LinearLayout.VERTICAL);
        setupBottomSheet.setPadding(dp(12), dp(10), dp(12), dp(10));

        // Selector de pestañas
        LinearLayout tabRow = new LinearLayout(this);
        tabRow.setOrientation(LinearLayout.HORIZONTAL);
        btnTabAlign = makeButton("Anclar Lote (P1->P2)", Color.parseColor("#1E5631"), Color.WHITE, Color.parseColor("#3B8C57"), 38);
        btnTabCorners = makeButton("N Esquinas (3D Montaña)", Color.parseColor("#222623"), Color.parseColor("#9CA39B"), Color.parseColor("#3C423D"), 38);
        LinearLayout.LayoutParams tabLp = new LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f);
        tabRow.addView(btnTabAlign, tabLp);
        LinearLayout.LayoutParams tabLp2 = new LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f);
        tabLp2.leftMargin = dp(6);
        tabRow.addView(btnTabCorners, tabLp2);
        btnTabAlign.setOnClickListener(v -> {
            setupTab = SetupTab.ALIGN_PLOT;
            syncUiVisibility();
        });
        btnTabCorners.setOnClickListener(v -> {
            setupTab = SetupTab.SCAN_CORNERS;
            syncUiVisibility();
        });
        setupBottomSheet.addView(tabRow);

        // --- Pestaña 1: Anclar Lote Actual (P1 -> P2) ---
        setupAlignPane = new LinearLayout(this);
        setupAlignPane.setOrientation(LinearLayout.VERTICAL);
        setupAlignPane.setPadding(0, dp(8), 0, dp(6));

        txtAlignHint = new TextView(this);
        txtAlignHint.setText("1. Apunta al suelo en P1 y pulsa Fijar P1. 2. Camina o apunta 3-5 m hacia P2 y fija la dirección (escala 1:1).");
        txtAlignHint.setTextSize(TypedValue.COMPLEX_UNIT_SP, 11.5f);
        setupAlignPane.addView(txtAlignHint);

        LinearLayout alignBtnRow = new LinearLayout(this);
        alignBtnRow.setOrientation(LinearLayout.HORIZONTAL);
        LinearLayout.LayoutParams rowMargin = new LinearLayout.LayoutParams(
            ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT
        );
        rowMargin.topMargin = dp(8);

        btnSetP1 = makeButton("Fijar P1 (Origen)", Color.parseColor("#1E5631"), Color.WHITE, Color.parseColor("#3B8C57"), 44);
        btnSetP2 = makeButton("Fijar Dirección P2", Color.parseColor("#1D5B8C"), Color.WHITE, Color.parseColor("#3B82F6"), 44);
        btnMirror = makeButton("Invertir lado", Color.parseColor("#222623"), Color.parseColor("#ECEEEB"), Color.parseColor("#3C423D"), 44);

        LinearLayout.LayoutParams eqLp1 = new LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f);
        LinearLayout.LayoutParams eqLp2 = new LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f);
        eqLp2.leftMargin = dp(6);
        alignBtnRow.addView(btnSetP1, eqLp1);
        alignBtnRow.addView(btnSetP2, eqLp2);
        alignBtnRow.addView(btnMirror, eqLp2);

        btnSetP1.setOnClickListener(v -> {
            pendingGlCommand = PendingGlCommand.SET_P1;
            vibrateMs(25);
        });
        btnSetP2.setOnClickListener(v -> {
            pendingGlCommand = PendingGlCommand.SET_P2;
            vibrateMs(30);
        });
        btnMirror.setOnClickListener(v -> {
            synchronized (dataLock) {
                mirrorSide = !mirrorSide;
            }
            vibrateMs(18);
            showToast(mirrorSide ? "Lado del lote invertido (espejo activo)." : "Orientación original restaurada.");
        });
        setupAlignPane.addView(alignBtnRow, rowMargin);
        setupBottomSheet.addView(setupAlignPane);

        // --- Pestaña 2: Escanear N Esquinas (3D Montaña) ---
        setupCornersPane = new LinearLayout(this);
        setupCornersPane.setOrientation(LinearLayout.VERTICAL);
        setupCornersPane.setPadding(0, dp(8), 0, dp(6));

        LinearLayout countRow = new LinearLayout(this);
        countRow.setOrientation(LinearLayout.HORIZONTAL);
        int[] counts = new int[] { 3, 4, 5, 6, 7, 8, 0 };
        for (int i = 0; i < counts.length; i++) {
            final int cVal = counts[i];
            String lbl = cVal == 0 ? "Libre" : String.valueOf(cVal);
            Button cb = makeButton(lbl, Color.parseColor("#222623"), Color.parseColor("#ECEEEB"), Color.parseColor("#3C423D"), 32);
            cb.setTag(cVal);
            cb.setTextSize(TypedValue.COMPLEX_UNIT_SP, 11f);
            cb.setPadding(dp(4), dp(4), dp(4), dp(4));
            LinearLayout.LayoutParams clp = new LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f);
            if (i > 0) clp.leftMargin = dp(4);
            cb.setOnClickListener(v -> {
                desiredCornerCount = cVal;
                refreshCornerCountStyles();
                updateCornersProgressText();
            });
            cornerCountButtons.add(cb);
            countRow.addView(cb, clp);
        }
        setupCornersPane.addView(countRow);

        txtCornersProgress = new TextView(this);
        txtCornersProgress.setTypeface(Typeface.MONOSPACE);
        txtCornersProgress.setTextSize(TypedValue.COMPLEX_UNIT_SP, 11.5f);
        txtCornersProgress.setPadding(0, dp(6), 0, dp(6));
        setupCornersPane.addView(txtCornersProgress);

        LinearLayout cornerActionRow = new LinearLayout(this);
        cornerActionRow.setOrientation(LinearLayout.HORIZONTAL);
        btnCaptureCorner = makeButton("Capturar Esquina P1", Color.parseColor("#1E5631"), Color.WHITE, Color.parseColor("#3B8C57"), 44);
        btnUndoCorner = makeButton("Deshacer", Color.parseColor("#222623"), Color.parseColor("#ECEEEB"), Color.parseColor("#3C423D"), 44);
        btnApplyCorners = makeButton("Aplicar N Esquinas", Color.parseColor("#1D5B8C"), Color.WHITE, Color.parseColor("#3B82F6"), 44);

        LinearLayout.LayoutParams capLp = new LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1.5f);
        LinearLayout.LayoutParams undoLp = new LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 0.9f);
        undoLp.leftMargin = dp(6);
        LinearLayout.LayoutParams appLp = new LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1.2f);
        appLp.leftMargin = dp(6);
        cornerActionRow.addView(btnCaptureCorner, capLp);
        cornerActionRow.addView(btnUndoCorner, undoLp);
        cornerActionRow.addView(btnApplyCorners, appLp);

        btnCaptureCorner.setOnClickListener(v -> {
            pendingGlCommand = PendingGlCommand.CAPTURE_CORNER;
            vibrateMs(30);
        });
        btnUndoCorner.setOnClickListener(v -> undoLastCorner());
        btnApplyCorners.setOnClickListener(v -> applyScannedCorners());

        setupCornersPane.addView(cornerActionRow);
        setupBottomSheet.addView(setupCornersPane);

        // Fila inferior común en Ajuste: Altura de cámara + Botón Bloquear y Pasar a Caminar
        LinearLayout footerRow = new LinearLayout(this);
        footerRow.setOrientation(LinearLayout.HORIZONTAL);
        footerRow.setGravity(Gravity.CENTER_VERTICAL);
        LinearLayout.LayoutParams footMargin = new LinearLayout.LayoutParams(
            ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT
        );
        footMargin.topMargin = dp(8);

        Button btnCamMinus = makeButton("-", Color.parseColor("#222623"), Color.parseColor("#ECEEEB"), Color.parseColor("#3C423D"), 38);
        txtCamHeight = new TextView(this);
        txtCamHeight.setTypeface(Typeface.MONOSPACE);
        txtCamHeight.setTextSize(TypedValue.COMPLEX_UNIT_SP, 11.5f);
        txtCamHeight.setGravity(Gravity.CENTER);
        txtCamHeight.setPadding(dp(6), 0, dp(6), 0);
        Button btnCamPlus = makeButton("+", Color.parseColor("#222623"), Color.parseColor("#ECEEEB"), Color.parseColor("#3C423D"), 38);

        btnCamMinus.setOnClickListener(v -> adjustCameraHeight(-0.05f));
        btnCamPlus.setOnClickListener(v -> adjustCameraHeight(+0.05f));

        btnLockAndWalk = makeButton("Bloquear Diseño y Pasar a Caminar", Color.parseColor("#1E5631"), Color.WHITE, Color.parseColor("#3B8C57"), 46);
        btnLockAndWalk.setOnClickListener(v -> {
            boolean anchored;
            synchronized (dataLock) {
                anchored = lotAnchor != null;
            }
            if (!anchored) {
                showToast("Fija primero P1 y P2 (o aplica N esquinas) antes de pasar a Caminar.");
                return;
            }
            uiMode = UiMode.WALK;
            unlockArmUntilMs = 0L;
            vibrateMs(35);
            syncUiVisibility();
            showToast("Candado activo · Camina libremente para marcar huecos.");
        });

        LinearLayout.LayoutParams stepBtnLp = new LinearLayout.LayoutParams(dp(38), ViewGroup.LayoutParams.WRAP_CONTENT);
        LinearLayout.LayoutParams lockLp = new LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f);
        lockLp.leftMargin = dp(8);
        footerRow.addView(btnCamMinus, stepBtnLp);
        footerRow.addView(txtCamHeight);
        footerRow.addView(btnCamPlus, stepBtnLp);
        footerRow.addView(btnLockAndWalk, lockLp);
        setupBottomSheet.addView(footerRow, footMargin);

        hudContainer.addView(setupBottomSheet, new FrameLayout.LayoutParams(
            ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT, Gravity.BOTTOM
        ));

        // ============================================================
        // ESTADO B — MODO CAMINAR (WALK — Candado Activo)
        // ============================================================
        walkTopPill = new LinearLayout(this);
        walkTopPill.setOrientation(LinearLayout.VERTICAL);
        walkTopPill.setPadding(dp(10), dp(8), dp(10), dp(8));

        LinearLayout walkTopRow1 = new LinearLayout(this);
        walkTopRow1.setOrientation(LinearLayout.HORIZONTAL);
        walkTopRow1.setGravity(Gravity.CENTER_VERTICAL);

        txtWalkTarget = new TextView(this);
        txtWalkTarget.setText("Buscando objetivo...");
        txtWalkTarget.setTextSize(TypedValue.COMPLEX_UNIT_SP, 13f);
        txtWalkTarget.setTypeface(Typeface.SANS_SERIF, Typeface.BOLD);

        txtWalkDistance = new TextView(this);
        txtWalkDistance.setText("-- m");
        txtWalkDistance.setTextSize(TypedValue.COMPLEX_UNIT_SP, 13f);
        txtWalkDistance.setTypeface(Typeface.MONOSPACE, Typeface.BOLD);
        txtWalkDistance.setPadding(dp(8), 0, dp(8), 0);

        txtWalkProgress = new TextView(this);
        txtWalkProgress.setText("0 / 0");
        txtWalkProgress.setTextSize(TypedValue.COMPLEX_UNIT_SP, 11.5f);
        txtWalkProgress.setTypeface(Typeface.MONOSPACE);

        walkTopRow1.addView(txtWalkTarget, new LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f));
        walkTopRow1.addView(txtWalkDistance);
        walkTopRow1.addView(txtWalkProgress);
        walkTopPill.addView(walkTopRow1);

        LinearLayout walkTopRow2 = new LinearLayout(this);
        walkTopRow2.setOrientation(LinearLayout.HORIZONTAL);
        LinearLayout.LayoutParams wt2Lp = new LinearLayout.LayoutParams(
            ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT
        );
        wt2Lp.topMargin = dp(6);

        btnWalkFilter = makeButton("Todo", Color.parseColor("#222623"), Color.parseColor("#ECEEEB"), Color.parseColor("#3C423D"), 32);
        btnWalkPosts3d = makeButton("Postes 3D: ON", Color.parseColor("#222623"), Color.parseColor("#ECEEEB"), Color.parseColor("#3C423D"), 32);
        btnWalkContrast = makeButton("Sol", Color.parseColor("#222623"), Color.parseColor("#ECEEEB"), Color.parseColor("#3C423D"), 32);
        btnWalkUnlock = makeButton("Ajustar", Color.parseColor("#222623"), Color.parseColor("#ECEEEB"), Color.parseColor("#3C423D"), 32);
        btnWalkSaveExit = makeButton("Guardar", Color.parseColor("#1D5B8C"), Color.WHITE, Color.parseColor("#3B82F6"), 32);

        btnWalkFilter.setOnClickListener(v -> cycleFilterMode());
        btnWalkPosts3d.setOnClickListener(v -> {
            showPosts3d = !showPosts3d;
            btnWalkPosts3d.setText(showPosts3d ? "Postes 3D: ON" : "Postes 3D: OFF");
        });
        btnWalkContrast.setOnClickListener(v -> toggleHighContrast());
        btnWalkUnlock.setOnClickListener(v -> handleUnlockTap());
        btnWalkSaveExit.setOnClickListener(v -> finishAndReturnResult());

        LinearLayout.LayoutParams chipLp = new LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f);
        LinearLayout.LayoutParams chipLpGap = new LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f);
        chipLpGap.leftMargin = dp(4);
        walkTopRow2.addView(btnWalkFilter, chipLp);
        walkTopRow2.addView(btnWalkPosts3d, chipLpGap);
        walkTopRow2.addView(btnWalkContrast, chipLpGap);
        walkTopRow2.addView(btnWalkUnlock, chipLpGap);
        walkTopRow2.addView(btnWalkSaveExit, chipLpGap);
        walkTopPill.addView(walkTopRow2, wt2Lp);

        hudContainer.addView(walkTopPill, new FrameLayout.LayoutParams(
            ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT, Gravity.TOP
        ));

        // Barra inferior minimalista: SOLO 2 botones grandes (usables con el pulgar)
        walkBottomBar = new LinearLayout(this);
        walkBottomBar.setOrientation(LinearLayout.HORIZONTAL);

        btnLevelFloor = makeButton("Nivelar piso aquí", Color.parseColor("#222623"), Color.parseColor("#ECEEEB"), Color.parseColor("#3C423D"), 56);
        btnLevelFloor.setTextSize(TypedValue.COMPLEX_UNIT_SP, 13.5f);
        btnMarkDone = makeButton("Marcar Listo", Color.parseColor("#1E5631"), Color.WHITE, Color.parseColor("#3B8C57"), 56);
        btnMarkDone.setTextSize(TypedValue.COMPLEX_UNIT_SP, 14f);

        btnLevelFloor.setOnClickListener(v -> {
            pendingGlCommand = PendingGlCommand.LEVEL_FLOOR;
            vibrateMs(25);
        });
        btnMarkDone.setOnClickListener(v -> markNearestDone());

        LinearLayout.LayoutParams b1Lp = new LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f);
        LinearLayout.LayoutParams b2Lp = new LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1.25f);
        b2Lp.leftMargin = dp(8);
        walkBottomBar.addView(btnLevelFloor, b1Lp);
        walkBottomBar.addView(btnMarkDone, b2Lp);

        hudContainer.addView(walkBottomBar, new FrameLayout.LayoutParams(
            ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT, Gravity.BOTTOM
        ));

        setContentView(root);
        updateCameraHeightLabel();
        refreshCornerCountStyles();
        updateCornersProgressText();
    }

    private void syncUiVisibility() {
        boolean isSetup = uiMode == UiMode.SETUP;
        setupTopBar.setVisibility(isSetup ? View.VISIBLE : View.GONE);
        setupBottomSheet.setVisibility(isSetup ? View.VISIBLE : View.GONE);
        walkTopPill.setVisibility(isSetup ? View.GONE : View.VISIBLE);
        walkBottomBar.setVisibility(isSetup ? View.GONE : View.VISIBLE);

        if (isSetup) {
            boolean align = setupTab == SetupTab.ALIGN_PLOT;
            setupAlignPane.setVisibility(align ? View.VISIBLE : View.GONE);
            setupCornersPane.setVisibility(align ? View.GONE : View.VISIBLE);
            btnTabAlign.setBackground(roundedBox(
                align ? Color.parseColor("#1E5631") : Color.parseColor("#222623"),
                align ? Color.parseColor("#3B8C57") : Color.parseColor("#3C423D"), 1, 6
            ));
            btnTabAlign.setTextColor(align ? Color.WHITE : Color.parseColor("#9CA39B"));
            btnTabCorners.setBackground(roundedBox(
                !align ? Color.parseColor("#1E5631") : Color.parseColor("#222623"),
                !align ? Color.parseColor("#3B8C57") : Color.parseColor("#3C423D"), 1, 6
            ));
            btnTabCorners.setTextColor(!align ? Color.WHITE : Color.parseColor("#9CA39B"));
        }
    }

    private void applyUiTheme() {
        int panelBg = highContrast ? Color.WHITE : Color.argb(235, 24, 26, 23);
        int panelBorder = highContrast ? Color.BLACK : Color.parseColor("#3C423D");
        int borderDp = highContrast ? 2 : 1;
        int primaryText = highContrast ? Color.BLACK : Color.parseColor("#ECEEEB");
        int subText = highContrast ? Color.parseColor("#111111") : Color.parseColor("#9CA39B");
        int accentDist = highContrast ? Color.parseColor("#1E5631") : Color.parseColor("#8CD3A4");

        setupTopBar.setBackground(roundedBox(panelBg, panelBorder, borderDp, 8));
        setupBottomSheet.setBackground(roundedBox(panelBg, panelBorder, borderDp, 8));
        walkTopPill.setBackground(roundedBox(panelBg, panelBorder, borderDp, 8));

        txtSetupStatus.setTextColor(primaryText);
        txtAlignHint.setTextColor(subText);
        txtCornersProgress.setTextColor(primaryText);
        txtCamHeight.setTextColor(primaryText);
        txtWalkTarget.setTextColor(primaryText);
        txtWalkDistance.setTextColor(accentDist);
        txtWalkProgress.setTextColor(subText);

        btnSetupContrast.setText(highContrast ? "Sol: ON" : "Sol");
        btnWalkContrast.setText(highContrast ? "Sol: ON" : "Sol");
    }

    private void toggleHighContrast() {
        highContrast = !highContrast;
        applyUiTheme();
    }

    private void adjustCameraHeight(float delta) {
        cameraHeightMeters = Math.max(1.0f, Math.min(2.2f, Math.round((cameraHeightMeters + delta) * 100f) / 100f));
        updateCameraHeightLabel();
    }

    private void updateCameraHeightLabel() {
        txtCamHeight.setText(String.format(Locale.US, "h=%.2fm", cameraHeightMeters));
    }

    private void refreshCornerCountStyles() {
        for (Button b : cornerCountButtons) {
            int tag = (Integer) b.getTag();
            boolean selected = tag == desiredCornerCount;
            b.setBackground(roundedBox(
                selected ? Color.parseColor("#1E5631") : Color.parseColor("#222623"),
                selected ? Color.parseColor("#3B8C57") : Color.parseColor("#3C423D"),
                1, 5
            ));
            b.setTextColor(selected ? Color.WHITE : Color.parseColor("#9CA39B"));
        }
    }

    private void updateCornersProgressText() {
        int captured;
        synchronized (dataLock) {
            captured = scannedCorners.size();
        }
        String targetStr = desiredCornerCount == 0 ? "Libre" : String.valueOf(desiredCornerCount);
        txtCornersProgress.setText(String.format(
            Locale.US,
            "Capturadas: %d / %s · Último ΔY: %+.2f m",
            captured, targetStr, lastMeasuredDeltaY
        ));
        btnCaptureCorner.setText("Capturar Esquina P" + (captured + 1));
    }

    private void undoLastCorner() {
        synchronized (dataLock) {
            if (!scannedCorners.isEmpty()) {
                AnchoredCorner removed = scannedCorners.remove(scannedCorners.size() - 1);
                if (removed.anchor != null) {
                    try { removed.anchor.detach(); } catch (Exception ignored) {}
                }
                syncOverlayCornersLocked();
            }
        }
        updateCornersProgressText();
        showToast("Última esquina eliminada.");
    }

    private void applyScannedCorners() {
        List<ArProjectionOverlayView.CapturedCorner3D> exportList = new ArrayList<>();
        synchronized (dataLock) {
            if (scannedCorners.size() < 3) {
                showToast("Captura al menos 3 esquinas 3D para cerrar el polígono.");
                return;
            }
            float[] p0 = readCornerPos(scannedCorners.get(0));
            float[] p1 = readCornerPos(scannedCorners.get(1));
            float dx = p1[0] - p0[0];
            float dz = p1[2] - p0[2];
            float dist01 = (float) Math.hypot(dx, dz);
            if (dist01 < 0.25f) {
                showToast("P1 y P2 están demasiado cerca (< 0.25 m).");
                return;
            }
            float scanYaw = (float) Math.atan2(dz, dx);
            float ux = dx / dist01;
            float uz = dz / dist01;
            // Perpendicular derecha (+Z local): (-uz, ux)
            float zx = -uz;
            float zz = ux;

            List<ArProjectionOverlayView.PerimeterPoint> nextPerim = new ArrayList<>();
            for (int i = 0; i < scannedCorners.size(); i++) {
                AnchoredCorner ac = scannedCorners.get(i);
                float[] pos = readCornerPos(ac);
                float rx = pos[0] - p0[0];
                float rz = pos[2] - p0[2];
                float lx = rx * ux + rz * uz;
                float lz = rx * zx + rz * zz;
                float dy = pos[1] - p0[1];

                ArProjectionOverlayView.CapturedCorner3D c3d = new ArProjectionOverlayView.CapturedCorner3D();
                c3d.index = i;
                c3d.id = "P" + (i + 1);
                c3d.worldX = pos[0];
                c3d.worldY = pos[1];
                c3d.worldZ = pos[2];
                c3d.localX = lx;
                c3d.localZ = lz;
                c3d.deltaY = dy;
                exportList.add(c3d);

                ArProjectionOverlayView.PerimeterPoint pp = new ArProjectionOverlayView.PerimeterPoint();
                pp.id = c3d.id;
                pp.localX = lx;
                pp.localZ = lz;
                pp.terrainY = dy;
                nextPerim.add(pp);
            }

            // Anclar el polígono al mundo en la esquina P1 capturada
            if (lotAnchor != null && lotAnchor != scannedCorners.get(0).anchor) {
                try { lotAnchor.detach(); } catch (Exception ignored) {}
            }
            lotAnchor = scannedCorners.get(0).anchor;
            anchorPosCache[0] = p0[0];
            anchorPosCache[1] = p0[1];
            anchorPosCache[2] = p0[2];
            yawRad = scanYaw;
            mirrorSide = false;
            floorOffsetY = 0f;
            perimeter.clear();
            perimeter.addAll(nextPerim);
            appliedCornersResult = exportList;
            overlayView.setSceneGeometry(targets, perimeter, wires);
        }
        vibrateMs(40);
        showToast(String.format(Locale.US, "Polígono 3D de %d esquinas aplicado. Pulsa Guardar y Volver para proyectarlo en 2D/3D.", exportList.size()));
    }

    private void cycleFilterMode() {
        if ("all".equals(filterMode)) {
            filterMode = "posts";
            btnWalkFilter.setText("Postes");
        } else if ("posts".equals(filterMode)) {
            filterMode = "plants";
            btnWalkFilter.setText("Plantas");
        } else {
            filterMode = "all";
            btnWalkFilter.setText("Todo");
        }
    }

    private void handleUnlockTap() {
        long now = System.currentTimeMillis();
        if (now <= unlockArmUntilMs) {
            unlockArmUntilMs = 0L;
            btnWalkUnlock.setText("Ajustar");
            uiMode = UiMode.SETUP;
            syncUiVisibility();
            vibrateMs(25);
        } else {
            unlockArmUntilMs = now + 2400L;
            btnWalkUnlock.setText("Confirmar");
            showToast("Toca nuevamente 'Confirmar' para desbloquear y volver a Ajuste.");
        }
    }

    private void markNearestDone() {
        String idToMark = nearestTargetId;
        if (idToMark == null) {
            showToast("Todos los puntos filtrados ya están marcados como listos.");
            return;
        }
        synchronized (dataLock) {
            for (ArProjectionOverlayView.TargetPoint tp : targets) {
                if (idToMark.equals(tp.id)) {
                    tp.status = "done";
                    updatedStatuses.put(tp.id, "done");
                    break;
                }
            }
            overlayView.setSceneGeometry(targets, perimeter, wires);
        }
        vibrateMs(45);
        showToast("Punto " + idToMark + " marcado como Listo.");
    }

    private void showToast(final String msg) {
        runOnUiThread(() -> {
            txtToast.setText(msg);
            txtToast.setVisibility(View.VISIBLE);
            txtToast.removeCallbacks(hideToastRunnable);
            txtToast.postDelayed(hideToastRunnable, 2800L);
        });
    }

    private final Runnable hideToastRunnable = () -> txtToast.setVisibility(View.GONE);

    @SuppressWarnings("deprecation")
    private void vibrateMs(long ms) {
        try {
            Vibrator v = (Vibrator) getSystemService(Context.VIBRATOR_SERVICE);
            if (v == null || !v.hasVibrator()) return;
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                v.vibrate(VibrationEffect.createOneShot(ms, VibrationEffect.DEFAULT_AMPLITUDE));
            } else {
                v.vibrate(ms);
            }
        } catch (Exception ignored) {
        }
    }

    private void finishWithError(String errorMessage) {
        Intent data = new Intent();
        data.putExtra(EXTRA_ERROR_MSG, errorMessage);
        setResult(Activity.RESULT_CANCELED, data);
        finish();
    }

    private void finishAndReturnResult() {
        JSONObject out = new JSONObject();
        try {
            JSONObject statusesObj = new JSONObject();
            synchronized (dataLock) {
                for (Map.Entry<String, String> e : updatedStatuses.entrySet()) {
                    statusesObj.put(e.getKey(), e.getValue());
                }
                out.put("updatedStatuses", statusesObj);

                if (appliedCornersResult != null && appliedCornersResult.size() >= 3) {
                    JSONArray cornersArr = new JSONArray();
                    for (ArProjectionOverlayView.CapturedCorner3D c : appliedCornersResult) {
                        JSONObject co = new JSONObject();
                        co.put("index", c.index);
                        co.put("localX", Math.round(c.localX * 1000.0) / 1000.0);
                        co.put("localZ", Math.round(c.localZ * 1000.0) / 1000.0);
                        co.put("deltaY", Math.round(c.deltaY * 1000.0) / 1000.0);
                        cornersArr.put(co);
                    }
                    out.put("capturedCorners", cornersArr);
                }
            }
            out.put("cameraHeightMeters", Math.round(cameraHeightMeters * 100.0) / 100.0);
        } catch (JSONException ignored) {
        }

        Intent data = new Intent();
        data.putExtra(EXTRA_RESULT_JSON, out.toString());
        setResult(Activity.RESULT_OK, data);
        finish();
    }

    @Override
    @SuppressWarnings("deprecation")
    public void onBackPressed() {
        finishAndReturnResult();
    }

    @Override
    protected void onResume() {
        super.onResume();

        if (checkSelfPermission(Manifest.permission.CAMERA) != PackageManager.PERMISSION_GRANTED) {
            requestPermissions(new String[] { Manifest.permission.CAMERA }, CAMERA_PERMISSION_CODE);
            return;
        }

        if (arSession == null) {
            try {
                ArCoreApk.InstallStatus installStatus = ArCoreApk.getInstance().requestInstall(this, userRequestedInstall);
                if (installStatus == ArCoreApk.InstallStatus.INSTALL_REQUESTED) {
                    userRequestedInstall = false;
                    return;
                }

                arSession = new Session(this);
                Config config = new Config(arSession);
                config.setPlaneFindingMode(Config.PlaneFindingMode.HORIZONTAL);
                config.setUpdateMode(Config.UpdateMode.LATEST_CAMERA_IMAGE);
                config.setFocusMode(Config.FocusMode.AUTO);
                if (arSession.isDepthModeSupported(Config.DepthMode.AUTOMATIC)) {
                    config.setDepthMode(Config.DepthMode.AUTOMATIC);
                }
                arSession.configure(config);
            } catch (UnavailableUserDeclinedInstallationException e) {
                finishWithError("Instalación de Servicios de Google Play para RA (ARCore) cancelada por el usuario.");
                return;
            } catch (UnavailableArcoreNotInstalledException e) {
                finishWithError("ARCore no está instalado en este teléfono. Instálalo desde Google Play o usa el modo Cámara Live 3DoF.");
                return;
            } catch (UnavailableApkTooOldException e) {
                finishWithError("Actualiza los Servicios de Google Play para RA (ARCore) en Google Play.");
                return;
            } catch (UnavailableSdkTooOldException e) {
                finishWithError("Versión de Agro Terrain requiere actualización del SDK ARCore.");
                return;
            } catch (UnavailableDeviceNotCompatibleException e) {
                finishWithError("Este dispositivo no es compatible con ARCore 6DoF. Usa el modo Cámara Live + Sensores (3DoF).");
                return;
            } catch (Exception e) {
                finishWithError("No se pudo iniciar ARCore: " + e.getMessage());
                return;
            }
        }

        try {
            arSession.resume();
        } catch (CameraNotAvailableException e) {
            arSession = null;
            finishWithError("La cámara está ocupada por otra aplicación. Cierra otras apps e intenta de nuevo.");
            return;
        }

        viewportChanged = true;
        glSurfaceView.onResume();
    }

    @Override
    protected void onPause() {
        super.onPause();
        if (arSession != null) {
            glSurfaceView.onPause();
            try {
                arSession.pause();
            } catch (Exception ignored) {
            }
        }
    }

    @Override
    protected void onDestroy() {
        super.onDestroy();
        synchronized (dataLock) {
            if (pendingP1Anchor != null) {
                try { pendingP1Anchor.detach(); } catch (Exception ignored) {}
                pendingP1Anchor = null;
            }
            if (lotAnchor != null) {
                try { lotAnchor.detach(); } catch (Exception ignored) {}
                lotAnchor = null;
            }
            for (AnchoredCorner ac : scannedCorners) {
                if (ac.anchor != null) {
                    try { ac.anchor.detach(); } catch (Exception ignored) {}
                }
            }
            scannedCorners.clear();
        }
        if (arSession != null) {
            try {
                arSession.close();
            } catch (Exception ignored) {
            }
            arSession = null;
        }
    }

    @Override
    public void onRequestPermissionsResult(int requestCode, String[] permissions, int[] grantResults) {
        super.onRequestPermissionsResult(requestCode, permissions, grantResults);
        if (requestCode == CAMERA_PERMISSION_CODE) {
            if (grantResults.length == 0 || grantResults[0] != PackageManager.PERMISSION_GRANTED) {
                finishWithError("Se requiere permiso de cámara para iniciar ARCore 6DoF.");
            }
        }
    }

    // =========================================================================
    // GLSurfaceView.Renderer — Ciclo 60 FPS en hilo OpenGL
    // =========================================================================
    @Override
    public void onSurfaceCreated(GL10 gl, EGLConfig config) {
        GLES20.glClearColor(0.08f, 0.09f, 0.08f, 1.0f);
        backgroundRenderer.createOnGlThread();
    }

    @Override
    public void onSurfaceChanged(GL10 gl, int width, int height) {
        GLES20.glViewport(0, 0, width, height);
        viewportWidth = Math.max(1, width);
        viewportHeight = Math.max(1, height);
        viewportChanged = true;
    }

    @SuppressWarnings("deprecation")
    private int getDisplayRotationCompat() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
            Display d = getDisplay();
            if (d != null) return d.getRotation();
        }
        Display d = getWindowManager().getDefaultDisplay();
        return d != null ? d.getRotation() : Surface.ROTATION_0;
    }

    @Override
    public void onDrawFrame(GL10 gl) {
        GLES20.glClear(GLES20.GL_COLOR_BUFFER_BIT | GLES20.GL_DEPTH_BUFFER_BIT);
        if (arSession == null) return;

        if (viewportChanged) {
            int rotation = getDisplayRotationCompat();
            arSession.setDisplayGeometry(rotation, viewportWidth, viewportHeight);
            viewportChanged = false;
        }

        try {
            arSession.setCameraTextureName(backgroundRenderer.getTextureId());
            Frame frame = arSession.update();
            backgroundRenderer.draw(frame);

            Camera camera = frame.getCamera();
            TrackingState trackingState = camera.getTrackingState();
            isTrackingOk = trackingState == TrackingState.TRACKING;

            if (!isTrackingOk) {
                updateHudIfDue(null, null);
                return;
            }

            float[] viewMatrix = new float[16];
            float[] projMatrix = new float[16];
            camera.getViewMatrix(viewMatrix, 0);
            camera.getProjectionMatrix(projMatrix, 0, 0.1f, 200.0f);

            Pose camPose = camera.getDisplayOrientedPose();
            float[] camPos = new float[] { camPose.tx(), camPose.ty(), camPose.tz() };
            float[] zAxis = camPose.getZAxis(); // En OpenGL -Z es adelante
            float[] xAxis = camPose.getXAxis(); // +X es derecha
            float[] fwd = new float[] { -zAxis[0], -zAxis[1], -zAxis[2] };

            // Leer poses actuales de anclas activas
            boolean hasAnchor;
            boolean hasPendingP1;
            float curYaw;
            boolean curMirror;
            float curFloorOffset;
            synchronized (dataLock) {
                hasAnchor = lotAnchor != null && lotAnchor.getTrackingState() == TrackingState.TRACKING;
                if (hasAnchor) {
                    Pose ap = lotAnchor.getPose();
                    anchorPosCache[0] = ap.tx();
                    anchorPosCache[1] = ap.ty();
                    anchorPosCache[2] = ap.tz();
                } else if (lotAnchor != null) {
                    hasAnchor = true; // mantener última posición válida si tracking es momentáneamente limitado
                }

                hasPendingP1 = pendingP1Anchor != null;
                if (pendingP1Anchor != null && pendingP1Anchor.getTrackingState() == TrackingState.TRACKING) {
                    Pose pp = pendingP1Anchor.getPose();
                    pendingP1PosCache[0] = pp.tx();
                    pendingP1PosCache[1] = pp.ty();
                    pendingP1PosCache[2] = pp.tz();
                }

                curYaw = yawRad;
                curMirror = mirrorSide;
                curFloorOffset = floorOffsetY;
            }

            // Hit-test central sobre planos horizontales ARCore (con fallback geométrico a cameraHeightMeters)
            float centerX = viewportWidth * 0.5f;
            float centerY = viewportHeight * 0.5f;
            HitResult bestPlaneHit = null;
            float[] hitPos = new float[3];
            boolean hasValidHit = false;
            boolean hasPlaneHit = false;

            List<HitResult> hits = frame.hitTest(centerX, centerY);
            for (HitResult hit : hits) {
                Trackable trackable = hit.getTrackable();
                if (trackable instanceof Plane) {
                    Plane plane = (Plane) trackable;
                    if (plane.getSubsumedBy() == null && plane.isPoseInPolygon(hit.getHitPose())) {
                        bestPlaneHit = hit;
                        break;
                    }
                } else if (trackable instanceof Point) {
                    Point pt = (Point) trackable;
                    if (pt.getOrientationMode() == Point.OrientationMode.ESTIMATED_SURFACE_NORMAL && bestPlaneHit == null) {
                        bestPlaneHit = hit;
                    }
                }
            }

            if (bestPlaneHit != null) {
                Pose hp = bestPlaneHit.getHitPose();
                hitPos[0] = hp.tx();
                hitPos[1] = hp.ty();
                hitPos[2] = hp.tz();
                hasValidHit = true;
                hasPlaneHit = true;
            } else {
                // Fallback geométrico: intersección del rayo central con el plano de suelo estimado
                float planeY = hasAnchor ? (anchorPosCache[1] + curFloorOffset) : (camPos[1] - cameraHeightMeters);
                if (fwd[1] < -0.05f) {
                    float t = (planeY - camPos[1]) / fwd[1];
                    if (t >= 0.4f && t <= 25.0f) {
                        hitPos[0] = camPos[0] + fwd[0] * t;
                        hitPos[1] = planeY;
                        hitPos[2] = camPos[2] + fwd[2] * t;
                        hasValidHit = true;
                    }
                }
            }
            isPlaneDetected = hasPlaneHit;

            // Ejecutar comandos encolados desde botones UI dentro del hilo GL válido
            PendingGlCommand cmd = pendingGlCommand;
            if (cmd != PendingGlCommand.NONE) {
                pendingGlCommand = PendingGlCommand.NONE;
                handleGlCommand(cmd, bestPlaneHit, hitPos, hasValidHit, hasPlaneHit, camPos);
                // Releer estado tras comando
                synchronized (dataLock) {
                    hasAnchor = lotAnchor != null;
                    hasPendingP1 = pendingP1Anchor != null;
                    curYaw = yawRad;
                    curMirror = mirrorSide;
                    curFloorOffset = floorOffsetY;
                }
            }

            // Actualizar objetivo más cercano pendiente
            computeNearestTarget(camPos, fwd, xAxis, hasAnchor, curYaw, curMirror, curFloorOffset);

            // Actualizar posiciones vivas de esquinas 3D capturadas
            synchronized (dataLock) {
                if (!scannedCorners.isEmpty()) {
                    syncOverlayCornersLocked();
                }
            }

            // Enviar matrices y estado al Canvas 60 FPS
            overlayView.updateFrameState(
                viewMatrix,
                projMatrix,
                camPos,
                hitPos,
                hasValidHit,
                hasPlaneHit,
                hasAnchor,
                anchorPosCache,
                curYaw,
                curMirror,
                curFloorOffset,
                showPosts3d,
                highContrast,
                filterMode,
                nearestTargetId,
                hasPendingP1,
                pendingP1PosCache
            );

            updateHudIfDue(camPos, hasPlaneHit ? hitPos : null);
        } catch (Throwable ignored) {
            // Proteger el hilo GL ante frames perdidos o pausa en curso
        }
    }

    private Anchor createSafeAnchor(HitResult hitResult, float[] fallbackPos) {
        try {
            if (hitResult != null) {
                return hitResult.createAnchor();
            }
            if (arSession != null) {
                return arSession.createAnchor(Pose.makeTranslation(fallbackPos[0], fallbackPos[1], fallbackPos[2]));
            }
        } catch (Exception ignored) {
        }
        return null;
    }

    private void handleGlCommand(
        PendingGlCommand cmd,
        HitResult planeHit,
        float[] hitPos,
        boolean hasValidHit,
        boolean hasPlaneHit,
        float[] camPos
    ) {
        if (cmd == PendingGlCommand.SET_P1) {
            if (!hasValidHit) {
                showToast("Apunta ligeramente hacia el suelo para fijar P1.");
                return;
            }
            Anchor a = createSafeAnchor(planeHit, hitPos);
            if (a == null) {
                showToast("Espera 1 segundo a que ARCore estabilice el seguimiento.");
                return;
            }
            synchronized (dataLock) {
                if (pendingP1Anchor != null) {
                    try { pendingP1Anchor.detach(); } catch (Exception ignored) {}
                }
                if (lotAnchor != null) {
                    try { lotAnchor.detach(); } catch (Exception ignored) {}
                    lotAnchor = null;
                }
                pendingP1Anchor = a;
                Pose p = a.getPose();
                pendingP1PosCache[0] = p.tx();
                pendingP1PosCache[1] = p.ty();
                pendingP1PosCache[2] = p.tz();
                floorOffsetY = 0f;
            }
            showToast("P1 anclado al suelo (6DoF). Ahora apunta 3-5 m hacia P2 y pulsa Fijar Dirección P2.");
        } else if (cmd == PendingGlCommand.SET_P2) {
            if (!hasValidHit) {
                showToast("Apunta hacia el suelo en dirección a P2.");
                return;
            }
            synchronized (dataLock) {
                if (pendingP1Anchor == null) {
                    showToast("Primero fija el origen P1.");
                    return;
                }
                Pose p1 = pendingP1Anchor.getPose();
                float dx = hitPos[0] - p1.tx();
                float dz = hitPos[2] - p1.tz();
                float dist = (float) Math.hypot(dx, dz);
                if (dist < 0.25f) {
                    showToast("P2 está a menos de 25 cm de P1. Apunta 3-5 m sobre la línea P1->P2.");
                    return;
                }
                yawRad = (float) Math.atan2(dz, dx);
                lotAnchor = pendingP1Anchor;
                pendingP1Anchor = null;
                anchorPosCache[0] = p1.tx();
                anchorPosCache[1] = p1.ty();
                anchorPosCache[2] = p1.tz();
                floorOffsetY = 0f;
                showToast(String.format(Locale.US, "Lote anclado en 6DoF (guía %.2f m · escala 1:1). Revisa y bloquea para caminar.", dist));
            }
        } else if (cmd == PendingGlCommand.CAPTURE_CORNER) {
            if (!hasValidHit) {
                showToast("Apunta al suelo de la esquina para capturar su posición 3D.");
                return;
            }
            Anchor a = createSafeAnchor(planeHit, hitPos);
            synchronized (dataLock) {
                int idx = scannedCorners.size();
                if (desiredCornerCount > 0 && idx >= desiredCornerCount) {
                    showToast("Ya capturaste las " + desiredCornerCount + " esquinas. Pulsa Aplicar N Esquinas.");
                    if (a != null) {
                        try { a.detach(); } catch (Exception ignored) {}
                    }
                    return;
                }
                float cx = a != null ? a.getPose().tx() : hitPos[0];
                float cy = a != null ? a.getPose().ty() : hitPos[1];
                float cz = a != null ? a.getPose().tz() : hitPos[2];
                String cid = "P" + (idx + 1);
                scannedCorners.add(new AnchoredCorner(idx, cid, a, cx, cy, cz));
                float p0y = readCornerPos(scannedCorners.get(0))[1];
                lastMeasuredDeltaY = cy - p0y;
                syncOverlayCornersLocked();
                showToast(String.format(Locale.US, "Esquina %s capturada (ΔY %+.2f m).", cid, lastMeasuredDeltaY));
            }
            runOnUiThread(this::updateCornersProgressText);
        } else if (cmd == PendingGlCommand.LEVEL_FLOOR) {
            float targetFloorY = hasPlaneHit ? hitPos[1] : (camPos[1] - cameraHeightMeters);
            synchronized (dataLock) {
                if (lotAnchor == null) {
                    showToast("Primero ancla el lote en Modo Ajuste.");
                    return;
                }
                // Buscar si estamos junto a un objetivo cercano (< 1.8 m) para alinear elevación local y deriva horizontal
                ArProjectionOverlayView.TargetPoint refTarget = null;
                if (nearestTargetId != null && nearestDistM < 1.8f) {
                    for (ArProjectionOverlayView.TargetPoint tp : targets) {
                        if (nearestTargetId.equals(tp.id)) {
                            refTarget = tp;
                            break;
                        }
                    }
                }
                float localRefY = refTarget != null ? refTarget.terrainY : 0f;

                if (refTarget != null && hasPlaneHit && arSession != null) {
                    float dirXx = (float) Math.cos(yawRad);
                    float dirXz = (float) Math.sin(yawRad);
                    float dirZx = mirrorSide ? dirXz : -dirXz;
                    float dirZz = mirrorSide ? -dirXx : dirXx;
                    float expectedX = anchorPosCache[0] + refTarget.localX * dirXx + refTarget.localZ * dirZx;
                    float expectedZ = anchorPosCache[2] + refTarget.localX * dirXz + refTarget.localZ * dirZz;
                    float shiftX = hitPos[0] - expectedX;
                    float shiftZ = hitPos[2] - expectedZ;
                    // Re-anclaje horizontal suave si la deriva es moderada (< 1.2 m)
                    if (Math.hypot(shiftX, shiftZ) < 1.2f) {
                        try {
                            Anchor newAnchor = arSession.createAnchor(Pose.makeTranslation(
                                anchorPosCache[0] + shiftX,
                                anchorPosCache[1],
                                anchorPosCache[2] + shiftZ
                            ));
                            lotAnchor.detach();
                            lotAnchor = newAnchor;
                            anchorPosCache[0] += shiftX;
                            anchorPosCache[2] += shiftZ;
                        } catch (Exception ignored) {
                        }
                    }
                }

                floorOffsetY = targetFloorY - (anchorPosCache[1] + localRefY);
                String levelMsg = refTarget != null
                    ? String.format(Locale.US, "Piso nivelado y re-anclado sobre %s (cámara %.2f m).", refTarget.id, cameraHeightMeters)
                    : String.format(Locale.US, "Piso nivelado aquí (cámara %.2f m).", cameraHeightMeters);
                showToast(levelMsg);
            }
        }
    }

    private float[] readCornerPos(AnchoredCorner ac) {
        if (ac.anchor != null && ac.anchor.getTrackingState() == TrackingState.TRACKING) {
            Pose p = ac.anchor.getPose();
            ac.fallbackX = p.tx();
            ac.fallbackY = p.ty();
            ac.fallbackZ = p.tz();
        }
        return new float[] { ac.fallbackX, ac.fallbackY, ac.fallbackZ };
    }

    private void syncOverlayCornersLocked() {
        List<ArProjectionOverlayView.CapturedCorner3D> list = new ArrayList<>();
        if (scannedCorners.isEmpty()) {
            overlayView.setCapturedCorners(list);
            return;
        }
        float p0y = readCornerPos(scannedCorners.get(0))[1];
        for (AnchoredCorner ac : scannedCorners) {
            float[] p = readCornerPos(ac);
            ArProjectionOverlayView.CapturedCorner3D c = new ArProjectionOverlayView.CapturedCorner3D();
            c.index = ac.index;
            c.id = ac.id;
            c.worldX = p[0];
            c.worldY = p[1];
            c.worldZ = p[2];
            c.deltaY = p[1] - p0y;
            list.add(c);
        }
        overlayView.setCapturedCorners(list);
    }

    private void computeNearestTarget(
        float[] camPos,
        float[] fwd,
        float[] xAxis,
        boolean hasAnchor,
        float curYaw,
        boolean curMirror,
        float curFloorOffset
    ) {
        if (!hasAnchor) {
            nearestTargetId = null;
            nearestTargetLabel = "Ancla el lote primero";
            nearestDistM = Float.MAX_VALUE;
            return;
        }

        float dirXx = (float) Math.cos(curYaw);
        float dirXz = (float) Math.sin(curYaw);
        float dirZx = curMirror ? dirXz : -dirXz;
        float dirZz = curMirror ? -dirXx : dirXx;

        float fwdLen = (float) Math.hypot(fwd[0], fwd[2]);
        float fx = fwdLen > 1e-4f ? fwd[0] / fwdLen : 0f;
        float fz = fwdLen > 1e-4f ? fwd[2] / fwdLen : -1f;
        float rxLen = (float) Math.hypot(xAxis[0], xAxis[2]);
        float rx = rxLen > 1e-4f ? xAxis[0] / rxLen : 1f;
        float rz = rxLen > 1e-4f ? xAxis[2] / rxLen : 0f;

        String bestId = null;
        String bestLabel = "Replanteo completado";
        float bestDist = Float.MAX_VALUE;
        float bestTurn = 0f;

        synchronized (dataLock) {
            for (ArProjectionOverlayView.TargetPoint tp : targets) {
                if ("done".equals(tp.status)) continue;
                boolean isPost = "post".equals(tp.kind);
                if ("posts".equals(filterMode) && !isPost) continue;
                if ("plants".equals(filterMode) && isPost) continue;

                float wx = anchorPosCache[0] + tp.localX * dirXx + tp.localZ * dirZx;
                float wz = anchorPosCache[2] + tp.localX * dirXz + tp.localZ * dirZz;
                float dx = wx - camPos[0];
                float dz = wz - camPos[2];
                float dist = (float) Math.hypot(dx, dz);
                if (dist < bestDist) {
                    bestDist = dist;
                    bestId = tp.id;
                    bestLabel = tp.label != null ? tp.label : tp.id;
                    float fwdDot = dx * fx + dz * fz;
                    float rightDot = dx * rx + dz * rz;
                    bestTurn = (float) Math.toDegrees(Math.atan2(rightDot, fwdDot));
                }
            }
        }

        nearestTargetId = bestId;
        nearestTargetLabel = bestLabel;
        nearestDistM = bestDist;
        nearestTurnDeg = bestTurn;
    }

    private String directionArrowForAngle(float deg) {
        if (deg >= -22.5f && deg <= 22.5f) return "↑";
        if (deg > 22.5f && deg < 67.5f) return "↗";
        if (deg >= 67.5f && deg <= 112.5f) return "→";
        if (deg > 112.5f && deg < 157.5f) return "↘";
        if (deg <= -22.5f && deg > -67.5f) return "↖";
        if (deg <= -67.5f && deg >= -112.5f) return "←";
        if (deg < -112.5f && deg > -157.5f) return "↙";
        return "↓";
    }

    private void updateHudIfDue(float[] camPos, float[] planeHitPos) {
        long now = System.currentTimeMillis();
        if (now - lastHudUpdateMs < 140L) return;
        lastHudUpdateMs = now;

        int doneCount = 0;
        int totalCount;
        synchronized (dataLock) {
            totalCount = targets.size();
            for (ArProjectionOverlayView.TargetPoint tp : targets) {
                if ("done".equals(tp.status)) doneCount++;
            }
        }

        final int fDone = doneCount;
        final int fTotal = totalCount;
        final boolean tracking = isTrackingOk;
        final boolean planeOk = isPlaneDetected;
        final String tId = nearestTargetId;
        final String tLabel = nearestTargetLabel;
        final float dist = nearestDistM;
        final float turn = nearestTurnDeg;

        runOnUiThread(() -> {
            if (uiMode == UiMode.SETUP) {
                if (!tracking) {
                    txtSetupStatus.setText("ARCore 6DoF · Mueve el celular suavemente para inicializar...");
                } else if (planeOk) {
                    txtSetupStatus.setText("ARCore 6DoF · Plano de suelo bloqueado · " + plotName);
                } else {
                    txtSetupStatus.setText("ARCore 6DoF · Rayo estimado (h=" + String.format(Locale.US, "%.2f", cameraHeightMeters) + "m)");
                }
            } else {
                if (unlockArmUntilMs > 0L && System.currentTimeMillis() > unlockArmUntilMs) {
                    unlockArmUntilMs = 0L;
                    btnWalkUnlock.setText("Ajustar");
                }
                if (tId != null && dist < Float.MAX_VALUE * 0.5f) {
                    String arrow = directionArrowForAngle(turn);
                    String distStr = dist < 1.0f
                        ? String.format(Locale.US, "%d cm", Math.round(dist * 100f))
                        : String.format(Locale.US, "%.2f m", dist);
                    txtWalkTarget.setText(arrow + " " + tLabel);
                    txtWalkDistance.setText(distStr);
                } else {
                    txtWalkTarget.setText("Replanteo completado");
                    txtWalkDistance.setText("OK");
                }
                txtWalkProgress.setText(fDone + " / " + fTotal);
            }
        });
    }
}
