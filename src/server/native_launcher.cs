// Thin executable wrapper for Chrome native messaging. GPL-3.0.
using System;
using System.IO;
using System.Diagnostics;
using System.Threading.Tasks;
using System.Web.Script.Serialization;
using System.Collections.Generic;
public static class NativeLauncher {
  static void Pump(Stream input, Stream output) {
    byte[] buffer=new byte[65536];int count;
    while((count=input.Read(buffer,0,buffer.Length))>0){output.Write(buffer,0,count);output.Flush();}
  }
  public static int Main(string[] args) {
    try {
      if(args.Length<1 || !args[0].StartsWith("chrome-extension://")) return 2;
      string root=Directory.GetParent(AppDomain.CurrentDomain.BaseDirectory.TrimEnd(Path.DirectorySeparatorChar)).FullName;
      var config=new JavaScriptSerializer().Deserialize<Dictionary<string,object>>(File.ReadAllText(Path.Combine(root,"data","server-config.json")));
      var info=new ProcessStartInfo((string)config["python"],"-u \""+Path.Combine(root,"src","server","native_host.py")+"\" \""+args[0]+"\"");
      info.UseShellExecute=false;info.CreateNoWindow=true;info.RedirectStandardInput=true;info.RedirectStandardOutput=true;info.RedirectStandardError=true;
      using(var child=Process.Start(info)) {
        Task.Run(()=> {try {Pump(Console.OpenStandardInput(),child.StandardInput.BaseStream);child.StandardInput.Close();} catch {}});
        Task.Run(()=> {try {child.StandardError.BaseStream.CopyTo(Stream.Null);} catch {}});
        Pump(child.StandardOutput.BaseStream,Console.OpenStandardOutput());
        child.WaitForExit();return child.ExitCode;
      }
    } catch {return 1;}
  }
}
