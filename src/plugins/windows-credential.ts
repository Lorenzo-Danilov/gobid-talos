export const WINDOWS_CREDENTIAL_SCRIPT = String.raw`
$ErrorActionPreference = 'Stop'
trap { [Console]::Error.WriteLine('Talos credential manager unavailable'); exit 1 }
Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;
using System.ComponentModel;
public static class TalosCredential {
  [StructLayout(LayoutKind.Sequential, CharSet=CharSet.Unicode)]
  public struct Credential {
    public uint Flags, Type;
    public string TargetName, Comment;
    public System.Runtime.InteropServices.ComTypes.FILETIME LastWritten;
    public uint CredentialBlobSize;
    public IntPtr CredentialBlob;
    public uint Persist, AttributeCount;
    public IntPtr Attributes;
    public string TargetAlias, UserName;
  }
  [DllImport("advapi32.dll", EntryPoint="CredReadW", CharSet=CharSet.Unicode, SetLastError=true)]
  static extern bool Read(string target, uint type, uint flags, out IntPtr credential);
  [DllImport("advapi32.dll", EntryPoint="CredWriteW", CharSet=CharSet.Unicode, SetLastError=true)]
  static extern bool Write(ref Credential credential, uint flags);
  [DllImport("advapi32.dll", EntryPoint="CredDeleteW", CharSet=CharSet.Unicode, SetLastError=true)]
  static extern bool Delete(string target, uint type, uint flags);
  [DllImport("advapi32.dll")] static extern void CredFree(IntPtr credential);
  public static string Load(string target) {
    IntPtr pointer;
    if (!Read(target, 1, 0, out pointer)) { int error=Marshal.GetLastWin32Error(); if(error==1168)return ""; throw new Win32Exception(error); }
    try {
      var credential=(Credential)Marshal.PtrToStructure(pointer, typeof(Credential));
      if(credential.CredentialBlobSize>2560)throw new Exception("Credential too large");
      var bytes=new byte[credential.CredentialBlobSize];
      Marshal.Copy(credential.CredentialBlob,bytes,0,bytes.Length);
      try{return Convert.ToBase64String(bytes);}finally{Array.Clear(bytes,0,bytes.Length);}
    } finally { CredFree(pointer); }
  }
  public static void Save(string target, string payload) {
    var bytes=Convert.FromBase64String(payload); if(bytes.Length>2560)throw new Exception("Credential too large");
    IntPtr pointer=Marshal.AllocHGlobal(bytes.Length);
    try {
      Marshal.Copy(bytes,0,pointer,bytes.Length);
      var credential=new Credential {Type=1,TargetName=target,Comment="GobidGroup Talos plugin configuration",CredentialBlobSize=(uint)bytes.Length,CredentialBlob=pointer,Persist=2,UserName=Environment.UserName};
      if(!Write(ref credential,0))throw new Win32Exception(Marshal.GetLastWin32Error());
    } finally { Array.Clear(bytes,0,bytes.Length); Marshal.Copy(bytes,0,pointer,bytes.Length); Marshal.FreeHGlobal(pointer); }
  }
  public static void Remove(string target) { if(!Delete(target,1,0)){int error=Marshal.GetLastWin32Error();if(error!=1168)throw new Win32Exception(error);} }
}
'@
$request = [Console]::In.ReadToEnd() | ConvertFrom-Json
if ($request.action -eq 'read') { [Console]::Out.Write([TalosCredential]::Load([string]$request.target)) }
elseif ($request.action -eq 'write') { [TalosCredential]::Save([string]$request.target,[string]$request.payload) }
elseif ($request.action -eq 'delete') { [TalosCredential]::Remove([string]$request.target) }
else { throw 'Unknown credential action' }
`;
