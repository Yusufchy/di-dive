// Real Windows 60fps Pointer Recording & Trail/Straight-Line Analyzer
// Captures genuine desktop screen frames over a solid dark backdrop while DI Dive moves its pointer,
// verifies ZERO breadcrumb dots/tail in EVERY frame, straight-line trajectory, zero stale pixels, and exact end landing.

using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Drawing;
using System.Drawing.Imaging;
using System.IO;
using System.Runtime.InteropServices;
using System.Text;
using System.Threading;

namespace PointerRecorder
{
    internal static class Program
    {
        [DllImport("user32.dll")]
        private static extern bool SetProcessDpiAwarenessContext(IntPtr dpiContext);
        [DllImport("user32.dll")]
        private static extern bool SetProcessDPIAware();

        private struct ComponentInfo
        {
            public int MinX, MinY, MaxX, MaxY, PixelCount;
            public double Cx, Cy;
        }

        private static List<ComponentInfo> FindBrightClusters(Bitmap bmp, out int totalBright)
        {
            int w = bmp.Width;
            int h = bmp.Height;
            totalBright = 0;
            bool[] bright = new bool[w * h];
            BitmapData bd = bmp.LockBits(new Rectangle(0, 0, w, h), ImageLockMode.ReadOnly, PixelFormat.Format24bppRgb);
            try
            {
                int stride = Math.Abs(bd.Stride);
                byte[] row = new byte[stride];
                for (int y = 0; y < h; y++)
                {
                    Marshal.Copy(new IntPtr(bd.Scan0.ToInt64() + (long)y * bd.Stride), row, 0, stride);
                    int yOff = y * w;
                    for (int x = 0; x < w; x++)
                    {
                        int off = x * 3;
                        byte b = row[off];
                        byte g = row[off + 1];
                        byte r = row[off + 2];
                        // Backdrop is dark (11,17,32); pointer ring/ticks/pill have high contrast luminance/accent
                        if (b > 110 || g > 110 || r > 110)
                        {
                            bright[yOff + x] = true;
                            totalBright++;
                        }
                    }
                }
            }
            finally
            {
                bmp.UnlockBits(bd);
            }

            // Downsample to 4x4 grid cells for fast connected-component clustering (12px neighborhood merges pointer ring+ticks+pill into 1 cluster, while any separated breadcrumb dot >= 22px away stands out!)
            int gw = (w + 3) / 4;
            int gh = (h + 3) / 4;
            int[] cellCounts = new int[gw * gh];
            for (int y = 0; y < h; y++)
            {
                int gy = y / 4;
                int yOff = y * w;
                for (int x = 0; x < w; x++)
                {
                    if (bright[yOff + x]) cellCounts[gy * gw + (x / 4)]++;
                }
            }

            bool[] visited = new bool[gw * gh];
            List<ComponentInfo> clusters = new List<ComponentInfo>();
            Queue<int> q = new Queue<int>();
            for (int gy = 0; gy < gh; gy++)
            {
                for (int gx = 0; gx < gw; gx++)
                {
                    int idx = gy * gw + gx;
                    if (visited[idx] || cellCounts[idx] == 0) continue;
                    visited[idx] = true;
                    q.Enqueue(idx);
                    int minX = gx * 4, maxX = gx * 4 + 3, minY = gy * 4, maxY = gy * 4 + 3;
                    int pix = 0;
                    double sumX = 0, sumY = 0;

                    while (q.Count > 0)
                    {
                        int cur = q.Dequeue();
                        int cx = cur % gw;
                        int cy = cur / gw;
                        int cnt = cellCounts[cur];
                        pix += cnt;
                        sumX += (cx * 4 + 2) * cnt;
                        sumY += (cy * 4 + 2) * cnt;
                        if (cx * 4 < minX) minX = cx * 4;
                        if (cx * 4 + 3 > maxX) maxX = cx * 4 + 3;
                        if (cy * 4 < minY) minY = cy * 4;
                        if (cy * 4 + 3 > maxY) maxY = cy * 4 + 3;

                        // 3-cell radius (=12px) joins reticle ring + ticks + adjacent pill into one unified pointer body,
                        // while any breadcrumb dot trailing >=22px behind remains a distinct cluster!
                        for (int dy = -3; dy <= 3; dy++)
                        {
                            int ny = cy + dy;
                            if (ny < 0 || ny >= gh) continue;
                            for (int dx = -3; dx <= 3; dx++)
                            {
                                int nx = cx + dx;
                                if (nx < 0 || nx >= gw) continue;
                                int nIdx = ny * gw + nx;
                                if (!visited[nIdx] && cellCounts[nIdx] > 0)
                                {
                                    visited[nIdx] = true;
                                    q.Enqueue(nIdx);
                                }
                            }
                        }
                    }

                    if (pix >= 4)
                    {
                        clusters.Add(new ComponentInfo
                        {
                            MinX = minX, MinY = minY, MaxX = maxX, MaxY = maxY,
                            PixelCount = pix,
                            Cx = sumX / pix,
                            Cy = sumY / pix
                        });
                    }
                }
            }
            return clusters;
        }

        private static bool FindRingCenter(Bitmap bmp, out double ringCx, out double ringCy, out int ringPixels)
        {
            // Locate exact center of the bright sky-blue reticle ring (excluding text pill by looking for high cyan-blue accent pixels around the ring perimeter)
            int w = bmp.Width;
            int h = bmp.Height;
            ringCx = 0; ringCy = 0; ringPixels = 0;
            BitmapData bd = bmp.LockBits(new Rectangle(0, 0, w, h), ImageLockMode.ReadOnly, PixelFormat.Format24bppRgb);
            try
            {
                int stride = Math.Abs(bd.Stride);
                byte[] row = new byte[stride];
                int minX = w, maxX = -1, minY = h, maxY = -1;
                // Find topmost accent pixel (the top tick of the reticle is always centered horizontally at cx and sits at cy - 28!)
                // More robust: find all accent pixels (B > 200 && G > 140 && R < 110) and locate the ring/ticks bounding box!
                List<Point> accentPts = new List<Point>();
                for (int y = 0; y < h; y++)
                {
                    Marshal.Copy(new IntPtr(bd.Scan0.ToInt64() + (long)y * bd.Stride), row, 0, stride);
                    for (int x = 0; x < w; x++)
                    {
                        int off = x * 3;
                        byte b = row[off];
                        byte g = row[off + 1];
                        byte r = row[off + 2];
                        if (b > 200 && g > 140 && r < 110)
                        {
                            accentPts.Add(new Point(x, y));
                        }
                    }
                }
                if (accentPts.Count < 20) return false;

                // The reticle ticks/ring are the topmost-leftmost compact symmetric feature (pill sits below-right at x+28..x+160, y+22..y+46)
                // Find the smallest Y among accent pixels -> that's the top tick tip at (cx, cy - 28)!
                int topY = h;
                foreach (Point p in accentPts) if (p.Y < topY) topY = p.Y;
                // Top tick spans topY .. topY + 7; its horizontal mean is the exact reticle X!
                double tickSumX = 0; int tickCnt = 0;
                foreach (Point p in accentPts)
                {
                    if (p.Y >= topY && p.Y <= topY + 6)
                    {
                        tickSumX += p.X;
                        tickCnt++;
                    }
                }
                if (tickCnt == 0) return false;
                double estCx = tickSumX / tickCnt;
                // Now take all accent pixels within circular radius 29px of (estCx, topY + 28) -> exact ring (r=20) + 4 ticks (r=22..28), excluding pill (r>=35.6)!
                double estCy = topY + 28.0;
                foreach (Point p in accentPts)
                {
                    double ddx = p.X - estCx;
                    double ddy = p.Y - estCy;
                    if (ddx * ddx + ddy * ddy <= 29.0 * 29.0)
                    {
                        if (p.X < minX) minX = p.X;
                        if (p.X > maxX) maxX = p.X;
                        if (p.Y < minY) minY = p.Y;
                        if (p.Y > maxY) maxY = p.Y;
                        ringPixels++;
                    }
                }
                if (ringPixels < 20 || maxX < minX || maxY < minY) return false;
                ringCx = (minX + maxX) / 2.0;
                ringCy = (minY + maxY) / 2.0;
                return true;
            }
            finally
            {
                bmp.UnlockBits(bd);
            }
        }

        private static int CountBrightInBox(Bitmap bmp, int cx, int cy, int halfSize)
        {
            int x0 = Math.Max(0, cx - halfSize);
            int y0 = Math.Max(0, cy - halfSize);
            int x1 = Math.Min(bmp.Width - 1, cx + halfSize);
            int y1 = Math.Min(bmp.Height - 1, cy + halfSize);
            int cnt = 0;
            BitmapData bd = bmp.LockBits(new Rectangle(0, 0, bmp.Width, bmp.Height), ImageLockMode.ReadOnly, PixelFormat.Format24bppRgb);
            try
            {
                int stride = Math.Abs(bd.Stride);
                byte[] row = new byte[stride];
                for (int y = y0; y <= y1; y++)
                {
                    Marshal.Copy(new IntPtr(bd.Scan0.ToInt64() + (long)y * bd.Stride), row, 0, stride);
                    for (int x = x0; x <= x1; x++)
                    {
                        int off = x * 3;
                        if (row[off] > 110 || row[off + 1] > 110 || row[off + 2] > 110) cnt++;
                    }
                }
            }
            finally
            {
                bmp.UnlockBits(bd);
            }
            return cnt;
        }

        public static void Main(string[] args)
        {
            try { SetProcessDpiAwarenessContext(new IntPtr(-4)); } catch { SetProcessDPIAware(); }
            // Args: originX originY width height startX startY endX endY durationMs outJsonPath
            int ox = int.Parse(args[0]);
            int oy = int.Parse(args[1]);
            int w = int.Parse(args[2]);
            int h = int.Parse(args[3]);
            int sx = int.Parse(args[4]);
            int sy = int.Parse(args[5]);
            int ex = int.Parse(args[6]);
            int ey = int.Parse(args[7]);
            int durMs = int.Parse(args[8]);
            string outPath = args[9];

            List<string> frameEntries = new List<string>();
            int maxClusterCount = 0;
            int framesWithPointer = 0;
            int framesWithTrailDots = 0;
            double maxPerpErrorPx = 0.0;
            double lastRingX = -1, lastRingY = -1;
            int finalStaleAtStartPixels = -1;

            double lineDx = ex - sx;
            double lineDy = ey - sy;
            double lineLen = Math.Max(1.0, Math.Sqrt(lineDx * lineDx + lineDy * lineDy));

            Stopwatch sw = Stopwatch.StartNew();
            int frameIdx = 0;
            while (sw.ElapsedMilliseconds < durMs)
            {
                using (Bitmap bmp = new Bitmap(w, h, PixelFormat.Format24bppRgb))
                {
                    using (Graphics g = Graphics.FromImage(bmp))
                    {
                        g.CopyFromScreen(ox, oy, 0, 0, new Size(w, h), CopyPixelOperation.SourceCopy);
                    }
                    int totalBright;
                    List<ComponentInfo> clusters = FindBrightClusters(bmp, out totalBright);
                    if (clusters.Count > maxClusterCount) maxClusterCount = clusters.Count;
                    double rcx, rcy; int rpix;
                    bool hasRing = FindRingCenter(bmp, out rcx, out rcy, out rpix);
                    if (hasRing)
                    {
                        framesWithPointer++;
                        double screenRx = ox + rcx;
                        double screenRy = oy + rcy;
                        lastRingX = screenRx;
                        lastRingY = screenRy;
                        double perp = Math.Abs((screenRx - sx) * lineDy - (screenRy - sy) * lineDx) / lineLen;
                        if (perp > maxPerpErrorPx) maxPerpErrorPx = perp;
                        if (clusters.Count > 1)
                        {
                            // Check if any extra cluster is detached from the pointer+pill body
                            bool hasDetachedDot = false;
                            foreach (ComponentInfo c in clusters)
                            {
                                double distToRing = Math.Sqrt(Math.Pow(c.Cx - rcx, 2) + Math.Pow(c.Cy - rcy, 2));
                                // Pill sits to the right/below within ~200px; anything behind/above or >32px behind along negative path is a trail/stale dot!
                                bool inPillRegion = (c.MinX >= rcx + 10 && c.MaxX <= rcx + 260 && c.MinY >= rcy - 40 && c.MaxY <= rcy + 70);
                                if (!inPillRegion && distToRing > 38.0)
                                {
                                    hasDetachedDot = true;
                                }
                            }
                            if (hasDetachedDot) framesWithTrailDots++;
                        }
                        finalStaleAtStartPixels = CountBrightInBox(bmp, sx - ox, sy - oy, 26);
                        frameEntries.Add(
                            "{\"frame\":" + frameIdx + ",\"tMs\":" + sw.ElapsedMilliseconds +
                            ",\"clusters\":" + clusters.Count + ",\"ringX\":" + Math.Round(screenRx, 1).ToString(System.Globalization.CultureInfo.InvariantCulture) +
                            ",\"ringY\":" + Math.Round(screenRy, 1).ToString(System.Globalization.CultureInfo.InvariantCulture) +
                            ",\"perpErrPx\":" + Math.Round(perp, 2).ToString(System.Globalization.CultureInfo.InvariantCulture) + "}"
                        );
                    }
                }
                frameIdx++;
                Thread.Sleep(14);
            }

            double endErrX = lastRingX >= 0 ? Math.Abs(lastRingX - ex) : 999;
            double endErrY = lastRingY >= 0 ? Math.Abs(lastRingY - ey) : 999;
            double endErrPx = Math.Sqrt(endErrX * endErrX + endErrY * endErrY);

            StringBuilder sb = new StringBuilder();
            sb.Append("{");
            sb.Append("\"totalFrames\":").Append(frameIdx).Append(",");
            sb.Append("\"framesWithPointer\":").Append(framesWithPointer).Append(",");
            sb.Append("\"maxClusterCount\":").Append(maxClusterCount).Append(",");
            sb.Append("\"framesWithTrailDots\":").Append(framesWithTrailDots).Append(",");
            sb.Append("\"maxPerpErrorPx\":").Append(Math.Round(maxPerpErrorPx, 2).ToString(System.Globalization.CultureInfo.InvariantCulture)).Append(",");
            sb.Append("\"lastRingX\":").Append(Math.Round(lastRingX, 1).ToString(System.Globalization.CultureInfo.InvariantCulture)).Append(",");
            sb.Append("\"lastRingY\":").Append(Math.Round(lastRingY, 1).ToString(System.Globalization.CultureInfo.InvariantCulture)).Append(",");
            sb.Append("\"endErrPx\":").Append(Math.Round(endErrPx, 2).ToString(System.Globalization.CultureInfo.InvariantCulture)).Append(",");
            sb.Append("\"finalStaleAtStartPixels\":").Append(finalStaleAtStartPixels).Append(",");
            sb.Append("\"frames\":[").Append(string.Join(",", frameEntries.ToArray())).Append("]");
            sb.Append("}");
            File.WriteAllText(outPath, sb.ToString(), new UTF8Encoding(false));
        }
    }
}
