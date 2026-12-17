import { Injectable } from "@nestjs/common";
import { hashPassword, verifyPassword } from "./password-digest.js";

@Injectable()
export class PasswordService {
  hash = hashPassword;
  verify = verifyPassword;
}
