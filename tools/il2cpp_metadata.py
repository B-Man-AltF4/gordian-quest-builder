"""Minimal global-metadata.dat (v31) reader: enough to resolve RuntimeHelpers.InitializeArray blobs.

Metadata-usage slots in the binary hold ((usageType << 29) | (index << 1) | 1). For InitializeArray the
usage is FieldInfo (4) -> fieldRefs[index] -> field of <PrivateImplementationDetails> -> fieldDefaultValues
-> bytes in fieldAndParameterDefaultValueData.
"""
import struct, functools

SECTIONS = ("stringLiteral stringLiteralData string events properties methods parameterDefaultValues "
            "fieldDefaultValues fieldAndParameterDefaultValueData fieldMarshaledSizes parameters fields "
            "genericParameters genericParameterConstraints genericContainers nestedTypes interfaces vtableMethods "
            "interfaceOffsets typeDefinitions images assemblies fieldRefs referencedAssemblies attributeData "
            "attributeDataRange unresolvedIndirectCallParameterTypes unresolvedIndirectCallParameterRanges "
            "windowsRuntimeTypeNames windowsRuntimeStrings exportedTypeDefinitions").split()
TYPEDEF_SIZE = 88


class Metadata:
    def __init__(self, path):
        self.d = open(path, "rb").read()
        assert struct.unpack_from("<I", self.d, 0)[0] == 0xFAB11BAF
        self.version = struct.unpack_from("<i", self.d, 4)[0]
        self.h = {n: struct.unpack_from("<ii", self.d, 8 + 8 * i) for i, n in enumerate(SECTIONS)}
        # field default values: fieldIndex -> dataIndex
        off, sz = self.h["fieldDefaultValues"]
        self.fdv = {}
        for i in range(sz // 12):
            fi, ti, di = struct.unpack_from("<iii", self.d, off + 12 * i)
            self.fdv[fi] = di

    def string(self, idx):
        off = self.h["string"][0] + idx
        end = self.d.index(b"\0", off)
        return self.d[off:end].decode("utf-8", "replace")

    def typedef(self, i):
        off = self.h["typeDefinitions"][0] + TYPEDEF_SIZE * i
        v = struct.unpack_from("<16i8HII", self.d, off)
        return {"name": self.string(v[0]), "namespace": self.string(v[1]), "fieldStart": v[8], "field_count": v[18]}

    @functools.lru_cache(None)
    def find_type(self, name, namespace=""):
        n = self.h["typeDefinitions"][1] // TYPEDEF_SIZE
        out = []
        for i in range(n):
            t = self.typedef(i)
            if t["name"] == name and t["namespace"] == namespace:
                out.append((i, t))
        return out

    def field_ref(self, idx):
        off = self.h["fieldRefs"][0] + 8 * idx
        return struct.unpack_from("<ii", self.d, off)  # (typeIndex, fieldIndex)

    def field_name(self, abs_index):
        off = self.h["fields"][0] + 12 * abs_index
        return self.string(struct.unpack_from("<i", self.d, off)[0])

    def default_data(self, abs_field_index, n):
        di = self.fdv.get(abs_field_index)
        if di is None:
            return None
        off = self.h["fieldAndParameterDefaultValueData"][0] + di
        return self.d[off:off + n]

    @staticmethod
    def decode_usage(v):
        if not v & 1:
            return None
        return (v >> 29) & 7, (v & 0x1FFFFFFE) >> 1


if __name__ == "__main__":
    import sys
    m = Metadata(sys.argv[1])
    print("version", m.version)
    for i, t in m.find_type("<PrivateImplementationDetails>"):
        print(i, t)
    print("fieldRef 3", m.field_ref(3), "fieldRef 175", m.field_ref(175))
