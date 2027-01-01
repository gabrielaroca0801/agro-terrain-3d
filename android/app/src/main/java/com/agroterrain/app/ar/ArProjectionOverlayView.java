package com.agroterrain.app.ar;

import android.content.Context;
import android.graphics.Canvas;
import android.graphics.Color;
import android.graphics.DashPathEffect;
import android.graphics.Paint;
import android.graphics.RectF;
import android.graphics.Typeface;
import android.opengl.Matrix;
import android.view.View;
import java.util.ArrayList;
import java.util.Collections;
import java.util.Comparator;
import java.util.List;
import java.util.Locale;

/**
 * Vista Canvas transparente superpuesta a 60 FPS que proyecta en 6DoF real
 * (viewMatrix + projMatrix de ARCore) el perímetro del lote, aros de replanteo,
 * postes 3D, cables superiores, retícula en el suelo y esquinas 3D capturadas.
 */
public class ArProjectionOverlayView extends View {
    public static final float NEAR_CLIP_W = 0.12f;
    public static final float AT_HOLE_THRESHOLD_M = 0.20f;
    private static final int RING_SEGMENTS = 16;

    public static class TargetPoint {
        public String id;
        public String kind; // "plant" | "post"
        public float localX;
        public float localZ;
        public float terrainY;
        public float height;
        public String label;
        public String status; // "pending" | "marked" | "done"
    }

    public static class PerimeterPoint {
        public String id;
        public float localX;
        public float localZ;
        public float terrainY;
    }

    public static class WireSpan {
        public float fromX;
        public float fromZ;
        public float fromTerrainY;
        public float fromRoofH;
        public float toX;
        public float toZ;
        public float toTerrainY;
        public float toRoofH;
        public boolean isPrimary;
    }

    public static class CapturedCorner3D {
        public int index;
        public String id;
        public float worldX;
        public float worldY;
        public float worldZ;
        public float localX;
        public float localZ;
        public float deltaY;
    }

    public static class FrameState {
        public final float[] viewMatrix = new float[16];
        public final float[] projMatrix = new float[16];
        public final float[] camPos = new float[3];
        public final float[] hitPos = new float[3];
        public final float[] anchorPos = new float[3];
        public boolean hasValidMatrices = false;
        public boolean hasValidHit = false;
        public boolean hasPlaneHit = false;
        public boolean hasAnchor = false;
        public float yawRad = 0f;
        public boolean mirrorSide = false;
        public float floorOffsetY = 0f;
        public boolean showPosts3d = true;
        public boolean highContrast = false;
        public String filterMode = "all"; // "all" | "posts" | "plants"
        public String nearestTargetId = null;
        public boolean hasPendingP1 = false;
        public final float[] pendingP1Pos = new float[3];
    }

    private final Object stateLock = new Object();
    private final FrameState state = new FrameState();
    private List<TargetPoint> targets = new ArrayList<>();
    private List<PerimeterPoint> perimeter = new ArrayList<>();
    private List<WireSpan> wires = new ArrayList<>();
    private List<CapturedCorner3D> capturedCorners = new ArrayList<>();

    // Buffers reutilizados en onDraw (cero asignaciones por vértice)
    private final float[] vpMatrix = new float[16];
    private final float[] vecIn = new float[4];
    private final float[] clipA = new float[4];
    private final float[] clipB = new float[4];
    private final float[] screenPt = new float[2];
    private final float[] cosRing = new float[RING_SEGMENTS + 1];
    private final float[] sinRing = new float[RING_SEGMENTS + 1];

    private final Paint paintReticleOk = new Paint(Paint.ANTI_ALIAS_FLAG);
    private final Paint paintReticleSearch = new Paint(Paint.ANTI_ALIAS_FLAG);
    private final Paint paintPerimeter = new Paint(Paint.ANTI_ALIAS_FLAG);
    private final Paint paintCapturedEdge = new Paint(Paint.ANTI_ALIAS_FLAG);
    private final Paint paintPlantRing = new Paint(Paint.ANTI_ALIAS_FLAG);
    private final Paint paintPostRing = new Paint(Paint.ANTI_ALIAS_FLAG);
    private final Paint paintDoneRing = new Paint(Paint.ANTI_ALIAS_FLAG);
    private final Paint paintHalo = new Paint(Paint.ANTI_ALIAS_FLAG);
    private final Paint paintPost3d = new Paint(Paint.ANTI_ALIAS_FLAG);
    private final Paint paintWire = new Paint(Paint.ANTI_ALIAS_FLAG);
    private final Paint paintLabelBg = new Paint(Paint.ANTI_ALIAS_FLAG);
    private final Paint paintLabelBorder = new Paint(Paint.ANTI_ALIAS_FLAG);
    private final Paint paintLabelText = new Paint(Paint.ANTI_ALIAS_FLAG);
    private final Paint paintHoleBannerBg = new Paint(Paint.ANTI_ALIAS_FLAG);
    private final Paint paintHoleBannerText = new Paint(Paint.ANTI_ALIAS_FLAG);
    private final RectF labelRect = new RectF();

    private final float density;

    public ArProjectionOverlayView(Context context) {
        super(context);
        setWillNotDraw(false);
        setBackgroundColor(Color.TRANSPARENT);
        density = context.getResources().getDisplayMetrics().density;

        for (int i = 0; i <= RING_SEGMENTS; i++) {
            double ang = (2.0 * Math.PI * i) / RING_SEGMENTS;
            cosRing[i] = (float) Math.cos(ang);
            sinRing[i] = (float) Math.sin(ang);
        }

        paintReticleOk.setStyle(Paint.Style.STROKE);
        paintReticleOk.setStrokeWidth(3.0f * density);
        paintReticleOk.setColor(Color.parseColor("#3B8C57"));

        paintReticleSearch.setStyle(Paint.Style.STROKE);
        paintReticleSearch.setStrokeWidth(2.6f * density);
        paintReticleSearch.setColor(Color.parseColor("#D97706"));
        paintReticleSearch.setPathEffect(new DashPathEffect(new float[] { 8f * density, 6f * density }, 0f));

        paintPerimeter.setStyle(Paint.Style.STROKE);
        paintPerimeter.setStrokeWidth(2.5f * density);
        paintPerimeter.setColor(Color.parseColor("#38BDF8"));

        paintCapturedEdge.setStyle(Paint.Style.STROKE);
        paintCapturedEdge.setStrokeWidth(3.0f * density);
        paintCapturedEdge.setColor(Color.parseColor("#F59E0B"));

        paintPlantRing.setStyle(Paint.Style.STROKE);
        paintPlantRing.setStrokeWidth(2.6f * density);
        paintPlantRing.setColor(Color.parseColor("#10B981"));

        paintPostRing.setStyle(Paint.Style.STROKE);
        paintPostRing.setStrokeWidth(2.8f * density);
        paintPostRing.setColor(Color.parseColor("#C2632C"));

        paintDoneRing.setStyle(Paint.Style.STROKE);
        paintDoneRing.setStrokeWidth(1.8f * density);
        paintDoneRing.setColor(Color.argb(105, 160, 170, 162));

        paintHalo.setStyle(Paint.Style.STROKE);
        paintHalo.setStrokeWidth(4.0f * density);
        paintHalo.setColor(Color.parseColor("#22C55E"));

        paintPost3d.setStyle(Paint.Style.STROKE);
        paintPost3d.setStrokeWidth(3.4f * density);
        paintPost3d.setStrokeCap(Paint.Cap.ROUND);
        paintPost3d.setColor(Color.argb(215, 180, 108, 62));

        paintWire.setStyle(Paint.Style.STROKE);
        paintWire.setStrokeWidth(1.6f * density);
        paintWire.setColor(Color.argb(185, 226, 232, 240));

        paintLabelBg.setStyle(Paint.Style.FILL);
        paintLabelBg.setColor(Color.argb(220, 24, 26, 23));

        paintLabelBorder.setStyle(Paint.Style.STROKE);
        paintLabelBorder.setStrokeWidth(1.0f * density);
        paintLabelBorder.setColor(Color.parseColor("#3C423D"));

        paintLabelText.setColor(Color.parseColor("#ECEEEB"));
        paintLabelText.setTypeface(Typeface.MONOSPACE);
        paintLabelText.setTextSize(11.0f * density);
        paintLabelText.setTextAlign(Paint.Align.CENTER);

        paintHoleBannerBg.setStyle(Paint.Style.FILL);
        paintHoleBannerBg.setColor(Color.parseColor("#1E5631"));

        paintHoleBannerText.setColor(Color.WHITE);
        paintHoleBannerText.setTypeface(Typeface.create(Typeface.MONOSPACE, Typeface.BOLD));
        paintHoleBannerText.setTextSize(12.5f * density);
        paintHoleBannerText.setTextAlign(Paint.Align.CENTER);
    }

    public void setSceneGeometry(
        List<TargetPoint> targets,
        List<PerimeterPoint> perimeter,
        List<WireSpan> wires
    ) {
        synchronized (stateLock) {
            this.targets = new ArrayList<>(targets);
            this.perimeter = new ArrayList<>(perimeter);
            this.wires = new ArrayList<>(wires);
        }
        postInvalidate();
    }

    public void setCapturedCorners(List<CapturedCorner3D> corners) {
        synchronized (stateLock) {
            this.capturedCorners = new ArrayList<>(corners);
        }
        postInvalidate();
    }

    public void updateFrameState(
        float[] viewMatrix,
        float[] projMatrix,
        float[] camPos,
        float[] hitPos,
        boolean hasValidHit,
        boolean hasPlaneHit,
        boolean hasAnchor,
        float[] anchorPos,
        float yawRad,
        boolean mirrorSide,
        float floorOffsetY,
        boolean showPosts3d,
        boolean highContrast,
        String filterMode,
        String nearestTargetId,
        boolean hasPendingP1,
        float[] pendingP1Pos
    ) {
        synchronized (stateLock) {
            if (viewMatrix != null && projMatrix != null) {
                System.arraycopy(viewMatrix, 0, state.viewMatrix, 0, 16);
                System.arraycopy(projMatrix, 0, state.projMatrix, 0, 16);
                state.hasValidMatrices = true;
            } else {
                state.hasValidMatrices = false;
            }
            if (camPos != null) {
                System.arraycopy(camPos, 0, state.camPos, 0, 3);
            }
            if (hitPos != null) {
                System.arraycopy(hitPos, 0, state.hitPos, 0, 3);
            }
            state.hasValidHit = hasValidHit;
            state.hasPlaneHit = hasPlaneHit;
            state.hasAnchor = hasAnchor;
            if (anchorPos != null) {
                System.arraycopy(anchorPos, 0, state.anchorPos, 0, 3);
            }
            state.yawRad = yawRad;
            state.mirrorSide = mirrorSide;
            state.floorOffsetY = floorOffsetY;
            state.showPosts3d = showPosts3d;
            state.highContrast = highContrast;
            state.filterMode = filterMode != null ? filterMode : "all";
            state.nearestTargetId = nearestTargetId;
            state.hasPendingP1 = hasPendingP1;
            if (pendingP1Pos != null) {
                System.arraycopy(pendingP1Pos, 0, state.pendingP1Pos, 0, 3);
            }
        }
        postInvalidate();
    }

    private void applyThemeColors(boolean highContrast) {
        if (highContrast) {
            paintReticleOk.setColor(Color.parseColor("#00A651"));
            paintPlantRing.setColor(Color.parseColor("#00C853"));
            paintPostRing.setColor(Color.parseColor("#FF6D00"));
            paintPerimeter.setColor(Color.parseColor("#0091EA"));
            paintLabelBg.setColor(Color.WHITE);
            paintLabelBorder.setColor(Color.BLACK);
            paintLabelBorder.setStrokeWidth(1.8f * density);
            paintLabelText.setColor(Color.BLACK);
        } else {
            paintReticleOk.setColor(Color.parseColor("#3B8C57"));
            paintPlantRing.setColor(Color.parseColor("#10B981"));
            paintPostRing.setColor(Color.parseColor("#C2632C"));
            paintPerimeter.setColor(Color.parseColor("#38BDF8"));
            paintLabelBg.setColor(Color.argb(220, 24, 26, 23));
            paintLabelBorder.setColor(Color.parseColor("#3C423D"));
            paintLabelBorder.setStrokeWidth(1.0f * density);
            paintLabelText.setColor(Color.parseColor("#ECEEEB"));
        }
    }

    private boolean projectPoint(float wx, float wy, float wz, int w, int h, float[] outXY) {
        vecIn[0] = wx;
        vecIn[1] = wy;
        vecIn[2] = wz;
        vecIn[3] = 1.0f;
        Matrix.multiplyMV(clipA, 0, vpMatrix, 0, vecIn, 0);
        if (clipA[3] <= NEAR_CLIP_W) {
            return false;
        }
        float ndcX = clipA[0] / clipA[3];
        float ndcY = clipA[1] / clipA[3];
        if (ndcX < -2.5f || ndcX > 2.5f || ndcY < -2.5f || ndcY > 2.5f) {
            return false;
        }
        outXY[0] = (ndcX + 1.0f) * 0.5f * w;
        outXY[1] = (1.0f - ndcY) * 0.5f * h;
        return true;
    }

    private void drawProjectedSegment(
        Canvas canvas,
        float ax, float ay, float az,
        float bx, float by, float bz,
        int w, int h,
        Paint paint
    ) {
        vecIn[0] = ax; vecIn[1] = ay; vecIn[2] = az; vecIn[3] = 1.0f;
        Matrix.multiplyMV(clipA, 0, vpMatrix, 0, vecIn, 0);
        vecIn[0] = bx; vecIn[1] = by; vecIn[2] = bz; vecIn[3] = 1.0f;
        Matrix.multiplyMV(clipB, 0, vpMatrix, 0, vecIn, 0);

        boolean aIn = clipA[3] > NEAR_CLIP_W;
        boolean bIn = clipB[3] > NEAR_CLIP_W;
        if (!aIn && !bIn) {
            return;
        }
        // Recorte limpio contra el plano cercano w = NEAR_CLIP_W para evitar líneas disparadas al infinito
        if (!aIn) {
            float t = (NEAR_CLIP_W - clipA[3]) / (clipB[3] - clipA[3]);
            for (int i = 0; i < 4; i++) {
                clipA[i] = clipA[i] + t * (clipB[i] - clipA[i]);
            }
        } else if (!bIn) {
            float t = (NEAR_CLIP_W - clipB[3]) / (clipA[3] - clipB[3]);
            for (int i = 0; i < 4; i++) {
                clipB[i] = clipB[i] + t * (clipA[i] - clipB[i]);
            }
        }

        float sx1 = ((clipA[0] / clipA[3]) + 1.0f) * 0.5f * w;
        float sy1 = (1.0f - (clipA[1] / clipA[3])) * 0.5f * h;
        float sx2 = ((clipB[0] / clipB[3]) + 1.0f) * 0.5f * w;
        float sy2 = (1.0f - (clipB[1] / clipB[3])) * 0.5f * h;
        canvas.drawLine(sx1, sy1, sx2, sy2, paint);
    }

    private void drawGroundRing(
        Canvas canvas,
        float cx, float cy, float cz,
        float radiusM,
        int w, int h,
        Paint paint
    ) {
        for (int i = 0; i < RING_SEGMENTS; i++) {
            float x1 = cx + cosRing[i] * radiusM;
            float z1 = cz + sinRing[i] * radiusM;
            float x2 = cx + cosRing[i + 1] * radiusM;
            float z2 = cz + sinRing[i + 1] * radiusM;
            drawProjectedSegment(canvas, x1, cy, z1, x2, cy, z2, w, h, paint);
        }
    }

    private void drawTag(Canvas canvas, String text, float sx, float sy) {
        float padH = 5.5f * density;
        float padV = 3.0f * density;
        float textW = paintLabelText.measureText(text);
        float textH = paintLabelText.getTextSize();
        labelRect.set(
            sx - textW * 0.5f - padH,
            sy - textH - padV * 2f,
            sx + textW * 0.5f + padH,
            sy
        );
        float r = 4.0f * density;
        canvas.drawRoundRect(labelRect, r, r, paintLabelBg);
        canvas.drawRoundRect(labelRect, r, r, paintLabelBorder);
        canvas.drawText(text, sx, sy - padV - 1.5f * density, paintLabelText);
    }

    private static float[] localToWorld(
        float localX, float localZ, float localY,
        float anchorX, float anchorY, float anchorZ,
        float floorOffsetY,
        float dirXx, float dirXz,
        float dirZx, float dirZz,
        float[] out
    ) {
        out[0] = anchorX + localX * dirXx + localZ * dirZx;
        out[1] = anchorY + floorOffsetY + localY;
        out[2] = anchorZ + localX * dirXz + localZ * dirZz;
        return out;
    }

    @Override
    protected void onDraw(Canvas canvas) {
        super.onDraw(canvas);
        int w = getWidth();
        int h = getHeight();
        if (w <= 0 || h <= 0) return;

        final FrameState snap = new FrameState();
        final List<TargetPoint> localTargets;
        final List<PerimeterPoint> localPerimeter;
        final List<WireSpan> localWires;
        final List<CapturedCorner3D> localCorners;

        synchronized (stateLock) {
            if (!state.hasValidMatrices) {
                return;
            }
            System.arraycopy(state.viewMatrix, 0, snap.viewMatrix, 0, 16);
            System.arraycopy(state.projMatrix, 0, snap.projMatrix, 0, 16);
            System.arraycopy(state.camPos, 0, snap.camPos, 0, 3);
            System.arraycopy(state.hitPos, 0, snap.hitPos, 0, 3);
            System.arraycopy(state.anchorPos, 0, snap.anchorPos, 0, 3);
            System.arraycopy(state.pendingP1Pos, 0, snap.pendingP1Pos, 0, 3);
            snap.hasValidMatrices = state.hasValidMatrices;
            snap.hasValidHit = state.hasValidHit;
            snap.hasPlaneHit = state.hasPlaneHit;
            snap.hasAnchor = state.hasAnchor;
            snap.yawRad = state.yawRad;
            snap.mirrorSide = state.mirrorSide;
            snap.floorOffsetY = state.floorOffsetY;
            snap.showPosts3d = state.showPosts3d;
            snap.highContrast = state.highContrast;
            snap.filterMode = state.filterMode;
            snap.nearestTargetId = state.nearestTargetId;
            snap.hasPendingP1 = state.hasPendingP1;

            localTargets = new ArrayList<>(targets);
            localPerimeter = new ArrayList<>(perimeter);
            localWires = new ArrayList<>(wires);
            localCorners = new ArrayList<>(capturedCorners);
        }

        applyThemeColors(snap.highContrast);
        Matrix.multiplyMM(vpMatrix, 0, snap.projMatrix, 0, snap.viewMatrix, 0);

        // 1. Retícula 3D en el suelo
        if (snap.hasValidHit) {
            Paint rPaint = snap.hasPlaneHit ? paintReticleOk : paintReticleSearch;
            drawGroundRing(canvas, snap.hitPos[0], snap.hitPos[1], snap.hitPos[2], 0.22f, w, h, rPaint);
            drawProjectedSegment(
                canvas,
                snap.hitPos[0] - 0.14f, snap.hitPos[1], snap.hitPos[2],
                snap.hitPos[0] + 0.14f, snap.hitPos[1], snap.hitPos[2],
                w, h, rPaint
            );
            drawProjectedSegment(
                canvas,
                snap.hitPos[0], snap.hitPos[1], snap.hitPos[2] - 0.14f,
                snap.hitPos[0], snap.hitPos[1], snap.hitPos[2] + 0.14f,
                w, h, rPaint
            );
        }

        // Marcador temporal de P1 antes de fijar P2
        if (snap.hasPendingP1 && !snap.hasAnchor) {
            drawGroundRing(
                canvas,
                snap.pendingP1Pos[0], snap.pendingP1Pos[1], snap.pendingP1Pos[2],
                0.28f, w, h, paintHalo
            );
            if (projectPoint(snap.pendingP1Pos[0], snap.pendingP1Pos[1] + 0.15f, snap.pendingP1Pos[2], w, h, screenPt)) {
                drawTag(canvas, "P1 (Origen)", screenPt[0], screenPt[1] - 6f * density);
            }
            if (snap.hasValidHit) {
                drawProjectedSegment(
                    canvas,
                    snap.pendingP1Pos[0], snap.pendingP1Pos[1], snap.pendingP1Pos[2],
                    snap.hitPos[0], snap.hitPos[1], snap.hitPos[2],
                    w, h, paintPerimeter
                );
            }
        }

        // 2. Esquinas 3D capturadas en modo "Escanear N Esquinas (3D Montaña)"
        if (!localCorners.isEmpty()) {
            for (int i = 0; i < localCorners.size(); i++) {
                CapturedCorner3D c = localCorners.get(i);
                drawGroundRing(canvas, c.worldX, c.worldY, c.worldZ, 0.24f, w, h, paintCapturedEdge);
                if (i > 0) {
                    CapturedCorner3D prev = localCorners.get(i - 1);
                    drawProjectedSegment(
                        canvas,
                        prev.worldX, prev.worldY, prev.worldZ,
                        c.worldX, c.worldY, c.worldZ,
                        w, h, paintCapturedEdge
                    );
                }
                if (projectPoint(c.worldX, c.worldY + 0.18f, c.worldZ, w, h, screenPt)) {
                    String tag = String.format(Locale.US, "%s (%+.2fm)", c.id, c.deltaY);
                    drawTag(canvas, tag, screenPt[0], screenPt[1] - 4f * density);
                }
            }
            if (localCorners.size() >= 3) {
                CapturedCorner3D first = localCorners.get(0);
                CapturedCorner3D last = localCorners.get(localCorners.size() - 1);
                drawProjectedSegment(
                    canvas,
                    last.worldX, last.worldY, last.worldZ,
                    first.worldX, first.worldY, first.worldZ,
                    w, h, paintCapturedEdge
                );
            }
        }

        if (!snap.hasAnchor) {
            return;
        }

        float dirXx = (float) Math.cos(snap.yawRad);
        float dirXz = (float) Math.sin(snap.yawRad);
        float dirZx = snap.mirrorSide ? dirXz : -dirXz;
        float dirZz = snap.mirrorSide ? -dirXx : dirXx;

        float[] pA = new float[3];
        float[] pB = new float[3];

        // 3. Perímetro del lote sobre elevación real terrainY
        int perimN = localPerimeter.size();
        if (perimN >= 3) {
            for (int i = 0; i < perimN; i++) {
                PerimeterPoint a = localPerimeter.get(i);
                PerimeterPoint b = localPerimeter.get((i + 1) % perimN);
                localToWorld(
                    a.localX, a.localZ, a.terrainY,
                    snap.anchorPos[0], snap.anchorPos[1], snap.anchorPos[2],
                    snap.floorOffsetY, dirXx, dirXz, dirZx, dirZz, pA
                );
                localToWorld(
                    b.localX, b.localZ, b.terrainY,
                    snap.anchorPos[0], snap.anchorPos[1], snap.anchorPos[2],
                    snap.floorOffsetY, dirXx, dirXz, dirZx, dirZz, pB
                );
                drawProjectedSegment(canvas, pA[0], pA[1], pA[2], pB[0], pB[1], pB[2], w, h, paintPerimeter);
                if (projectPoint(pA[0], pA[1] + 0.12f, pA[2], w, h, screenPt)) {
                    drawTag(canvas, a.id, screenPt[0], screenPt[1] - 4f * density);
                }
            }
        }

        // 4. Cables superiores (si Postes 3D está activo)
        if (snap.showPosts3d && !"plants".equals(snap.filterMode)) {
            for (WireSpan wire : localWires) {
                localToWorld(
                    wire.fromX, wire.fromZ, wire.fromTerrainY + wire.fromRoofH,
                    snap.anchorPos[0], snap.anchorPos[1], snap.anchorPos[2],
                    snap.floorOffsetY, dirXx, dirXz, dirZx, dirZz, pA
                );
                localToWorld(
                    wire.toX, wire.toZ, wire.toTerrainY + wire.toRoofH,
                    snap.anchorPos[0], snap.anchorPos[1], snap.anchorPos[2],
                    snap.floorOffsetY, dirXx, dirXz, dirZx, dirZz, pB
                );
                drawProjectedSegment(canvas, pA[0], pA[1], pA[2], pB[0], pB[1], pB[2], w, h, paintWire);
            }
        }

        // 5. Aros de replanteo y postes 3D + etiquetas de los más cercanos
        List<LabelCandidate> labelCandidates = new ArrayList<>();
        String atHoleLabel = null;

        for (TargetPoint t : localTargets) {
            boolean isPost = "post".equals(t.kind);
            if ("posts".equals(snap.filterMode) && !isPost) continue;
            if ("plants".equals(snap.filterMode) && isPost) continue;

            localToWorld(
                t.localX, t.localZ, t.terrainY,
                snap.anchorPos[0], snap.anchorPos[1], snap.anchorPos[2],
                snap.floorOffsetY, dirXx, dirXz, dirZx, dirZz, pA
            );

            boolean isDone = "done".equals(t.status);
            boolean isNearest = t.id != null && t.id.equals(snap.nearestTargetId);

            float dxCam = pA[0] - snap.camPos[0];
            float dzCam = pA[2] - snap.camPos[2];
            float distCam = (float) Math.hypot(dxCam, dzCam);

            float distHit = Float.MAX_VALUE;
            if (snap.hasValidHit) {
                distHit = (float) Math.hypot(pA[0] - snap.hitPos[0], pA[2] - snap.hitPos[2]);
            }
            boolean isAtHole = !isDone && (distCam < AT_HOLE_THRESHOLD_M || distHit < AT_HOLE_THRESHOLD_M);

            float ringRadius = isPost ? 0.18f : 0.25f;
            Paint ringPaint = isDone ? paintDoneRing : (isPost ? paintPostRing : paintPlantRing);
            drawGroundRing(canvas, pA[0], pA[1], pA[2], ringRadius, w, h, ringPaint);

            if (isNearest || isAtHole) {
                drawGroundRing(canvas, pA[0], pA[1], pA[2], ringRadius + 0.08f, w, h, paintHalo);
            }
            if (isAtHole && atHoleLabel == null) {
                atHoleLabel = t.id;
            }

            if (snap.showPosts3d && isPost && t.height > 0.2f) {
                localToWorld(
                    t.localX, t.localZ, t.terrainY + t.height,
                    snap.anchorPos[0], snap.anchorPos[1], snap.anchorPos[2],
                    snap.floorOffsetY, dirXx, dirXz, dirZx, dirZz, pB
                );
                Paint postPaint = isDone ? paintDoneRing : paintPost3d;
                drawProjectedSegment(canvas, pA[0], pA[1], pA[2], pB[0], pB[1], pB[2], w, h, postPaint);
            }

            if (distCam <= 16.0f || isNearest) {
                float labelY = pA[1] + (isPost && snap.showPosts3d ? Math.min(1.4f, t.height * 0.6f) : 0.12f);
                if (projectPoint(pA[0], labelY, pA[2], w, h, screenPt)) {
                    String txt = isDone ? (t.id + " OK") : t.id;
                    labelCandidates.add(new LabelCandidate(txt, screenPt[0], screenPt[1], distCam, isNearest));
                }
            }
        }

        // Mostrar como máximo 14 etiquetas más cercanas para mantener legibilidad a 60 FPS
        Collections.sort(labelCandidates, new Comparator<LabelCandidate>() {
            @Override
            public int compare(LabelCandidate a, LabelCandidate b) {
                if (a.priority != b.priority) return a.priority ? -1 : 1;
                return Float.compare(a.dist, b.dist);
            }
        });
        int maxLabels = Math.min(14, labelCandidates.size());
        for (int i = 0; i < maxLabels; i++) {
            LabelCandidate lc = labelCandidates.get(i);
            drawTag(canvas, lc.text, lc.sx, lc.sy - 6f * density);
        }

        // Banner "AQUÍ VA EL HUECO" cuando la cámara o retícula está a < 20 cm
        if (atHoleLabel != null) {
            String msg = "AQUÍ VA EL HUECO · " + atHoleLabel;
            float bw = paintHoleBannerText.measureText(msg) + 28f * density;
            float bh = 32f * density;
            float cx = w * 0.5f;
            float cy = h * 0.36f;
            labelRect.set(cx - bw * 0.5f, cy - bh * 0.5f, cx + bw * 0.5f, cy + bh * 0.5f);
            canvas.drawRoundRect(labelRect, 6f * density, 6f * density, paintHoleBannerBg);
            canvas.drawText(msg, cx, cy + 4.5f * density, paintHoleBannerText);
        }
    }

    private static class LabelCandidate {
        final String text;
        final float sx;
        final float sy;
        final float dist;
        final boolean priority;

        LabelCandidate(String text, float sx, float sy, float dist, boolean priority) {
            this.text = text;
            this.sx = sx;
            this.sy = sy;
            this.dist = dist;
            this.priority = priority;
        }
    }
}
