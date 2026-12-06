// =============================================================================
//  BESC Kit Status — Streamer.bot (Execute C# Code)
//  Streamkit fase 1. De BESC Kit-agent vraagt deze actie elke 10 seconden op via
//  de WebSocket-server (DoAction). De actie leest de OBS-verbinding, of je live
//  bent en de huidige scène, en stuurt dat terug als WebSocket-bericht
//  {besc:"kitstatus", obs, live, scene}. Ze verandert niets aan OBS of de stream.
// =============================================================================
using System;
using Newtonsoft.Json;
using Newtonsoft.Json.Linq;

public class CPHInline
{
    public bool Execute()
    {
        var o = new JObject();
        o["besc"] = "kitstatus";
        bool obs = false;
        try { obs = CPH.ObsIsConnected(0); } catch { obs = false; }
        o["obs"] = obs;
        if (obs)
        {
            try { o["live"] = CPH.ObsIsStreaming(0); } catch { o["live"] = null; }
            try { o["scene"] = CPH.ObsGetCurrentScene(0); } catch { o["scene"] = null; }
        }
        else { o["live"] = null; o["scene"] = null; }
        CPH.WebsocketBroadcastJson(o.ToString(Formatting.None));
        return true;
    }
}
